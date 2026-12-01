import { ESTILO_TRECHO_JS } from './styleScript.js';
import { CAMADAS_BASE, CAMADA_PADRAO, CAMADA_SATELITE } from './camadaBase.js';

export const MAP_HTML = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
<style>
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; user-select: none; }
  html, body, #map {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    background: #ffffff;
    overflow: hidden;
    touch-action: none;
  }
  .basemap {
    filter: grayscale(0.75) contrast(0.88) brightness(1.06) saturate(0.5);
    opacity: 0.92;
  }
  .basemap-satellite {
    opacity: 1;
  }
  .ol-control.ol-zoom,
  .ol-zoom {
    top: 12px !important;
    right: 12px !important;
    left: auto !important;
    bottom: auto !important;
    width: auto !important;
    display: flex !important;
    flex-direction: column !important;
    gap: 6px !important;
    background: transparent !important;
    background-color: transparent !important;
    padding: 0 !important;
    border: 0 !important;
    border-radius: 0 !important;
    box-shadow: none !important;
  }
  .ol-control.ol-zoom button,
  .ol-zoom button {
    background: #045127 !important;
    background-color: #045127 !important;
    color: #ffffff !important;
    border: 1px solid #045127 !important;
    width: 36px !important;
    height: 36px !important;
    font-size: 18px !important;
    font-weight: 700 !important;
    line-height: 1 !important;
    border-radius: 6px !important;
    margin: 0 !important;
    padding: 0 !important;
    box-shadow: 0 2px 6px rgba(0, 0, 0, .18) !important;
  }
  .ol-attribution {
    display: none !important;
  }
  #fallback-canvas {
    display: none;
    width: 100%;
    height: 100%;
    background: #ffffff;
  }
  .map--picking,
  .map--picking *,
  #fallback-canvas.map--picking {
    cursor: crosshair !important;
  }
  #fallback-zoom {
    display: none;
    position: absolute;
    top: 12px;
    right: 12px;
    z-index: 2;
    flex-direction: column;
    gap: 6px;
    background: transparent;
    padding: 0;
  }
  #fallback-zoom[hidden] { display: none !important; }
  #fallback-zoom button {
    background: #045127;
    color: #ffffff;
    border: 1px solid #045127;
    width: 36px;
    height: 36px;
    font-size: 18px;
    font-weight: 700;
    line-height: 1;
    border-radius: 6px;
    margin: 0;
    padding: 0;
    box-shadow: 0 2px 6px rgba(0, 0, 0, .18);
  }
</style>
</head>
<body>
<div id="map"></div>
<canvas id="fallback-canvas"></canvas>
<div id="fallback-zoom" hidden>
  <button type="button" id="fallback-zoom-in" aria-label="Aproximar mapa">+</button>
  <button type="button" id="fallback-zoom-out" aria-label="Afastar mapa">−</button>
</div>

<script>

(function () {
  function iniciarMapa() {
  function postToRN(payload) {
    if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
      window.ReactNativeWebView.postMessage(JSON.stringify(payload));
    }
  }

  var estiloTrecho = ${ESTILO_TRECHO_JS};
  var CAMADAS_BASE = ${JSON.stringify(CAMADAS_BASE)};
  var CAMADA_PADRAO = ${JSON.stringify(CAMADA_PADRAO)};
  var CAMADA_SATELITE = ${JSON.stringify(CAMADA_SATELITE)};

  function normalizarCamadaBase(valor) {
    return valor === CAMADA_SATELITE ? CAMADA_SATELITE : CAMADA_PADRAO;
  }

  var state = {
    features: [],
    routeGeometry: null,
    segments: [],
    altRoutes: [],
    highlightSegments: [],
    gpsTrailGeometry: null,
    routeObservations: [],
    occurrences: [],
    occCategoryFilter: null,
    unofficialStreets: [],
    draftStreetVertices: [],
    draftStreetGeometry: null,
    visits: [],
    showOccurrences: true,
    position: null,
    markers: [],
    picking: false,
    basemapMode: CAMADA_PADRAO,
    bottomInsetPx: 0
  };

  function corOcorrencia(classificacao) {
    if (classificacao === 'evita' || classificacao === 'bloqueio_total') return '#dc2626';
    if (classificacao === 'penaliza' || classificacao === 'penalidade_severa') return '#d97706';
    return '#2563eb';
  }
  function atualizarClassePickingMapa(ativo) {
    var m = document.getElementById('map');
    var c = document.getElementById('fallback-canvas');
    if (m && m.classList) m.classList.toggle('map--picking', !!ativo);
    if (c && c.classList) c.classList.toggle('map--picking', !!ativo);
  }
  function glifoCategoria(categoria) {
    var mapa = {
      escada: '≡',
      rua_ingreme: '↗',
      animais: '!',
      terreno_irregular: '≈',
      obstrucao_passagem: '✕',
      // Preservação visual de registros históricos anteriores
      escadaria: '≡',
      passagem_estreita: '⇥',
      buracos: '●',
      alagamento: '∿',
      obra_bloqueio: '✕',
      calcada_inexistente: '!',
      obstaculo: '▲',
      outras: '•'
    };
    return mapa[categoria] || '•';
  }
  function ehLegadoCategoria(categoria) {
    return categoria && categoria !== 'escada' && categoria !== 'rua_ingreme' &&
      categoria !== 'animais' && categoria !== 'terreno_irregular' && categoria !== 'obstrucao_passagem';
  }
  function filtrarOcorrenciasVisiveis(lista) {
    var f = state.occCategoryFilter;
    if (!f || f === 'todas') return lista || [];
    if (f === '__legado__') {
      return (lista || []).filter(function (o) { return ehLegadoCategoria(o && o.categoria); });
    }
    return (lista || []).filter(function (o) {
      if (!o) return false;
      if (o.categoria === f) return true;
      if (f === 'escada' && o.categoria === 'escadaria') return true;
      return false;
    });
  }
  function metaVisualVisita(status, planejada) {
    if (status === 'oportunistica_sugerida') return { fill: '#7c3aed', glyph: '+', base: false };
    if (status === 'realizada') return { fill: '#15803d', glyph: '✓', base: false };
    if (status === 'nao_realizada') return { fill: '#dc2626', glyph: '✕', base: false };
    if (planejada === false) return { fill: '#64748b', glyph: '•', base: true };
    return { fill: '#0f766e', glyph: 'P', base: false };
  }
  function calcularPaddingFit(base) {
    var extraBottom = Math.max(0, Number(state.bottomInsetPx) || 0);
    return [Math.max(44, base), base, base + extraBottom, base];
  }

  // =========================================================================
  // MODO 1: OpenLayers 10 (com mapa-base OSM / Satélite + camadas vetoriais)
  // =========================================================================
  if (window.ol) {
    var ol = window.ol;
    var osmLayer = new ol.layer.Tile({
      className: 'basemap',
      visible: true,
      zIndex: 0,
      source: new ol.source.OSM({
        maxZoom: 19,
        interpolate: true
      }),
      opacity: 1
    });
    var satDef = CAMADAS_BASE[CAMADA_SATELITE];
    var satSource = ol.source && typeof ol.source.XYZ === 'function'
      ? new ol.source.XYZ({
          url: satDef.url,
          maxZoom: satDef.maxZoom,
          interpolate: satDef.interpolate,
          attributions: satDef.atribuicaoHtml,
          attributionsCollapsible: false
        })
      : null;
    var satLayer = satSource
      ? new ol.layer.Tile({
          className: 'basemap-satellite',
          visible: false,
          zIndex: 0,
          source: satSource,
          opacity: 1
        })
      : null;

    var baseLayers = satLayer ? [osmLayer, satLayer] : [osmLayer];
    var mapOpts = {
      target: document.getElementById('map'),
      layers: baseLayers,
      view: new ol.View({
        center: ol.proj.fromLonLat([-46.4255, -23.7031]),
        zoom: 13,
        minZoom: 5,
        maxZoom: 22
      })
    };
    if (ol.control && ol.control.defaults && typeof ol.control.defaults.defaults === 'function') {
      mapOpts.controls = ol.control.defaults.defaults({ attribution: false });
    }
    var map = new ol.Map(mapOpts);

    var errosSatelite = 0;
    var satCarregado = false;
    function emitirStatusBase(status, message) {
      postToRN({
        type: 'BASEMAP_STATUS',
        mode: state.basemapMode,
        status: status,
        message: message || ''
      });
    }

    function aplicarCamadaBase(modo) {
      var proximo = normalizarCamadaBase(modo);
      state.basemapMode = proximo;
      errosSatelite = 0;
      if (proximo === CAMADA_SATELITE && satLayer) {
        if (typeof osmLayer.setVisible === 'function') osmLayer.setVisible(false);
        else osmLayer.visible = false;
        if (typeof satLayer.setVisible === 'function') satLayer.setVisible(true);
        else satLayer.visible = true;
        satCarregado = false;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          emitirStatusBase('offline', 'Sem conexão com a internet: imagens de satélite exigem rede ativa. Você pode voltar para o Mapa padrão.');
        } else {
          emitirStatusBase('loading', '');
        }
      } else if (proximo === CAMADA_SATELITE && !satLayer) {
        emitirStatusBase('unavailable', 'Camada de satélite indisponível nesta versão do mapa.');
      } else {
        if (satLayer) {
          if (typeof satLayer.setVisible === 'function') satLayer.setVisible(false);
          else satLayer.visible = false;
        }
        if (typeof osmLayer.setVisible === 'function') osmLayer.setVisible(true);
        else osmLayer.visible = true;
        emitirStatusBase('ready', '');
      }
    }

    if (satSource && typeof satSource.on === 'function') {
      satSource.on('tileloadstart', function () {
        if (state.basemapMode !== CAMADA_SATELITE) return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          emitirStatusBase('offline', 'Sem conexão com a internet: imagens de satélite exigem rede ativa. Você pode voltar para o Mapa padrão.');
        }
      });
      satSource.on('tileloadend', function () {
        if (state.basemapMode !== CAMADA_SATELITE) return;
        errosSatelite = 0;
        satCarregado = true;
        emitirStatusBase('ready', '');
      });
      satSource.on('tileloaderror', function () {
        if (state.basemapMode !== CAMADA_SATELITE) return;
        errosSatelite += 1;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          emitirStatusBase('offline', 'Sem conexão com a internet: imagens de satélite indisponíveis. O mapa padrão continua disponível.');
          return;
        }
        var limite = satCarregado ? 5 : 3;
        if (errosSatelite >= limite) {
          emitirStatusBase('unavailable', 'Não foi possível carregar as imagens de satélite no momento. Você pode voltar para o Mapa padrão.');
        }
      });
    }

    if (window.addEventListener) {
      window.addEventListener('offline', function () {
        if (state.basemapMode === CAMADA_SATELITE) {
          emitirStatusBase('offline', 'Conexão perdida: novas imagens de satélite não podem ser baixadas offline.');
        }
      });
      window.addEventListener('online', function () {
        if (state.basemapMode === CAMADA_SATELITE) {
          errosSatelite = 0;
          emitirStatusBase('loading', '');
          if (satSource && typeof satSource.refresh === 'function') satSource.refresh();
        }
      });
    }

    var axisCasingSource = new ol.source.Vector({ features: [] });
    var axisCasingLayer = new ol.layer.Vector({
      source: axisCasingSource,
      zIndex: 10,
      declutter: true,
      style: new ol.style.Style({
        stroke: new ol.style.Stroke({
          color: 'rgba(255,255,255,0.9)',
          width: 3.6,
          lineCap: 'round',
          lineJoin: 'round'
        })
      })
    });

    var axisSource = new ol.source.Vector({ features: [] });
    var styleOfficial = new ol.style.Style({
      stroke: new ol.style.Stroke({
        color: '#4d5f73',
        width: 1.8,
        lineCap: 'round',
        lineJoin: 'round'
      })
    });
    var styleUnofficial = new ol.style.Style({
      stroke: new ol.style.Stroke({
        color: '#c2620d',
        width: 1.7,
        lineCap: 'round',
        lineJoin: 'round',
        lineDash: [4, 3]
      })
    });

    var axisLayer = new ol.layer.Vector({
      source: axisSource,
      zIndex: 11,
      declutter: true,
      style: function (feature) {
        return Number(feature.get('COD_LOG')) === 0 ? styleUnofficial : styleOfficial;
      }
    });

    var routeSource = new ol.source.Vector({ features: [] });
    var routeLayer = new ol.layer.Vector({
      source: routeSource,
      zIndex: 20,
      style: function (feature) {
        var t = estiloTrecho({ cor: feature.get('cor'), retorno: feature.get('retorno'),
          visivel: feature.get('visivel'), situacao: feature.get('situacao') });
        if (!t.visivel) return null;
        return [
          new ol.style.Style({ stroke: new ol.style.Stroke({ color: t.haloCor, width: t.halo, lineCap: 'round', lineJoin: 'round', lineDash: t.dash }) }),
          new ol.style.Style({ stroke: new ol.style.Stroke({ color: t.contornoCor, width: t.contorno, lineCap: 'round', lineJoin: 'round', lineDash: t.dash }) }),
          new ol.style.Style({ stroke: new ol.style.Stroke({ color: t.nucleoCor, width: t.nucleo, lineCap: 'round', lineJoin: 'round', lineDash: t.dash }) })
        ];
      }
    });

    var markerSource = new ol.source.Vector({ features: [] });
    var markerLayer = new ol.layer.Vector({
      source: markerSource,
      zIndex: 25,
      style: function (feature) {
        var kind = feature.get('kind');
        var rotulo = feature.get('rotulo') || '';
        var color = kind === 'origem' ? '#2ea043' : kind === 'destino' ? '#f85149' : '#045127';
        return new ol.style.Style({
          image: new ol.style.Circle({
            radius: 10,
            fill: new ol.style.Fill({ color: color }),
            stroke: new ol.style.Stroke({ color: '#ffffff', width: 2.5 })
          }),
          text: new ol.style.Text({
            text: rotulo,
            font: 'bold 12px sans-serif',
            fill: new ol.style.Fill({ color: '#ffffff' })
          })
        });
      }
    });

    map.addLayer(axisCasingLayer);
    map.addLayer(axisLayer);
    map.addLayer(routeLayer);
    map.addLayer(markerLayer);
    var positionSource = new ol.source.Vector({ features: [] });
    map.addLayer(new ol.layer.Vector({ source: positionSource, zIndex: 30,
      style: function (feature) {
        var sim = feature.get('simulado');
        return new ol.style.Style({ image: new ol.style.Circle({ radius: sim ? 7 : 8.5,
          fill: new ol.style.Fill({ color: sim ? '#7c3aed' : '#0ea5e9' }),
          stroke: new ol.style.Stroke({ color: '#ffffff', width: sim ? 2.5 : 3 }) }) });
      }
    }));

    // Camadas colaborativas adicionadas após positionSource para preservar índices 0..4
    var altRouteSource = new ol.source.Vector({ features: [] });
    var altRouteLayer = new ol.layer.Vector({
      source: altRouteSource,
      zIndex: 18,
      style: function () {
        return [
          new ol.style.Style({ stroke: new ol.style.Stroke({ color: 'rgba(255,255,255,0.8)', width: 7, lineCap: 'round', lineJoin: 'round' }) }),
          new ol.style.Style({ stroke: new ol.style.Stroke({ color: 'rgba(100,116,139,0.75)', width: 4, lineCap: 'round', lineJoin: 'round', lineDash: [10, 6] }) })
        ];
      }
    });
    var occSegmentSource = new ol.source.Vector({ features: [] });
    var occSegmentLayer = new ol.layer.Vector({
      source: occSegmentSource,
      zIndex: 19,
      style: function (feature) {
        var c = corOcorrencia(feature.get('classificacao'));
        var gType = feature.getGeometry && feature.getGeometry().getType && feature.getGeometry().getType();
        if (gType === 'Point') {
          return new ol.style.Style({
            image: new ol.style.Circle({
              radius: 17,
              fill: new ol.style.Fill({ color: 'rgba(255,255,255,0.22)' }),
              stroke: new ol.style.Stroke({ color: c, width: 2.5 })
            })
          });
        }
        return [
          new ol.style.Style({ stroke: new ol.style.Stroke({ color: 'rgba(255,255,255,0.9)', width: 9, lineCap: 'round', lineJoin: 'round' }) }),
          new ol.style.Style({ stroke: new ol.style.Stroke({ color: c, width: 5, lineCap: 'round', lineJoin: 'round' }) })
        ];
      }
    });
    var unofficialStreetsSource = new ol.source.Vector({ features: [] });
    var unofficialStreetsLayer = new ol.layer.Vector({
      source: unofficialStreetsSource,
      zIndex: 17,
      style: function (feature, resolution) {
        var nome = (feature.get && feature.get('nome')) || '';
        var st = [
          new ol.style.Style({ stroke: new ol.style.Stroke({ color: 'rgba(255,255,255,0.92)', width: 5.5, lineCap: 'round', lineJoin: 'round' }) }),
          new ol.style.Style({ stroke: new ol.style.Stroke({ color: '#0d9488', width: 3, lineCap: 'round', lineJoin: 'round', lineDash: [8, 5] }) })
        ];
        if (nome && resolution < 2.5 && ol.style && ol.style.Text) {
          st.push(new ol.style.Style({
            text: new ol.style.Text({
              text: nome,
              placement: 'line',
              font: '600 11px sans-serif',
              fill: new ol.style.Fill({ color: '#0f766e' }),
              stroke: new ol.style.Stroke({ color: '#ffffff', width: 3 })
            })
          }));
        }
        return st;
      }
    });
    var draftStreetSource = new ol.source.Vector({ features: [] });
    var draftStreetLayer = new ol.layer.Vector({
      source: draftStreetSource,
      zIndex: 28,
      style: function (feature) {
        var gType = feature.getGeometry && feature.getGeometry().getType && feature.getGeometry().getType();
        if (gType === 'Point') {
          return new ol.style.Style({
            image: new ol.style.Circle({
              radius: 6,
              fill: new ol.style.Fill({ color: '#0f766e' }),
              stroke: new ol.style.Stroke({ color: '#ffffff', width: 2 })
            })
          });
        }
        return [
          new ol.style.Style({ stroke: new ol.style.Stroke({ color: 'rgba(6,182,212,0.34)', width: 13, lineCap: 'round', lineJoin: 'round' }) }),
          new ol.style.Style({ stroke: new ol.style.Stroke({ color: '#ffffff', width: 7.5, lineCap: 'round', lineJoin: 'round' }) }),
          new ol.style.Style({ stroke: new ol.style.Stroke({ color: '#0d9488', width: 4.5, lineCap: 'round', lineJoin: 'round' }) })
        ];
      }
    });
    var occSource = new ol.source.Vector({ features: [] });
    var occClusterSource = ol.source && typeof ol.source.Cluster === 'function'
      ? new ol.source.Cluster({ distance: 38, minDistance: 22, source: occSource })
      : occSource;
    var occLayer = new ol.layer.Vector({
      source: occClusterSource,
      zIndex: 23,
      visible: true,
      style: function (feature) {
        var inner = typeof feature.get === 'function' ? feature.get('features') : null;
        if (inner && inner.length > 1) {
          var temBloqueio = inner.some(function (it) { return it.get('classificacao') === 'evita'; });
          var temSevera = inner.some(function (it) { return it.get('classificacao') === 'penaliza'; });
          var corCl = temBloqueio ? '#dc2626' : (temSevera ? '#d97706' : '#2563eb');
          return new ol.style.Style({
            image: new ol.style.Circle({
              radius: 13,
              fill: new ol.style.Fill({ color: corCl }),
              stroke: new ol.style.Stroke({ color: '#ffffff', width: 2.5 })
            }),
            text: new ol.style.Text({
              text: String(inner.length),
              font: 'bold 11px sans-serif',
              fill: new ol.style.Fill({ color: '#ffffff' })
            })
          });
        }
        var target = inner && inner.length === 1 ? inner[0] : feature;
        var cls = target.get('classificacao');
        var glyph = glifoCategoria(target.get('categoria'));
        return new ol.style.Style({
          image: new ol.style.Circle({
            radius: 10,
            fill: new ol.style.Fill({ color: corOcorrencia(cls) }),
            stroke: new ol.style.Stroke({ color: '#ffffff', width: 2.2 })
          }),
          text: new ol.style.Text({
            text: glyph,
            font: 'bold 11px sans-serif',
            fill: new ol.style.Fill({ color: '#ffffff' })
          })
        });
      }
    });
    var gpsTrailSource = new ol.source.Vector({ features: [] });
    var gpsTrailLayer = new ol.layer.Vector({
      source: gpsTrailSource,
      zIndex: 21,
      style: function () {
        return [
          new ol.style.Style({
            stroke: new ol.style.Stroke({ color: 'rgba(255,255,255,0.9)', width: 6, lineCap: 'round', lineJoin: 'round' })
          }),
          new ol.style.Style({
            stroke: new ol.style.Stroke({ color: '#047857', width: 3.4, lineCap: 'round', lineJoin: 'round', lineDash: [8, 6] })
          })
        ];
      }
    });
    var routeObsSource = new ol.source.Vector({ features: [] });
    var routeObsLayer = new ol.layer.Vector({
      source: routeObsSource,
      zIndex: 27,
      style: function (feature) {
        var st = feature.get('status');
        var fill = st === 'CONCLUIDA' ? '#15803d' : st === 'REABERTA' ? '#b45309' : '#1d4ed8';
        return new ol.style.Style({
          image: new ol.style.Circle({
            radius: 8.5,
            fill: new ol.style.Fill({ color: fill }),
            stroke: new ol.style.Stroke({ color: '#ffffff', width: 2.2 })
          }),
          text: new ol.style.Text({
            text: 'O',
            font: 'bold 10px sans-serif',
            fill: new ol.style.Fill({ color: '#ffffff' })
          })
        });
      }
    });

    var positionAccuracySource = new ol.source.Vector({ features: [] });
    var positionAccuracyLayer = new ol.layer.Vector({
      source: positionAccuracySource,
      zIndex: 29,
      style: function (feature) {
        var tipo = feature.get('tipo');
        if (tipo === 'halo') {
          return new ol.style.Style({
            image: new ol.style.Circle({
              radius: 15,
              fill: new ol.style.Fill({ color: 'rgba(14, 165, 233, 0.24)' }),
              stroke: new ol.style.Stroke({ color: 'rgba(2, 132, 199, 0.45)', width: 1.5 })
            })
          });
        }
        return new ol.style.Style({
          fill: new ol.style.Fill({ color: 'rgba(14, 165, 233, 0.14)' }),
          stroke: new ol.style.Stroke({ color: 'rgba(2, 132, 199, 0.48)', width: 1.5 })
        });
      }
    });

    var visitSource = new ol.source.Vector({ features: [] });
    var visitLayer = new ol.layer.Vector({
      source: visitSource,
      zIndex: 24,
      style: function (feature) {
        var meta = metaVisualVisita(feature.get('status'), feature.get('planejada'));
        var vr = meta.base ? 8 : 12;
        var shape = ol.style && typeof ol.style.RegularShape === 'function'
          ? new ol.style.RegularShape({
              points: 4,
              radius: vr,
              angle: 0,
              fill: new ol.style.Fill({ color: meta.fill }),
              stroke: new ol.style.Stroke({ color: '#ffffff', width: meta.base ? 1.6 : 2.2 })
            })
          : new ol.style.Circle({
              radius: meta.base ? 7 : 10,
              fill: new ol.style.Fill({ color: meta.fill }),
              stroke: new ol.style.Stroke({ color: '#ffffff', width: meta.base ? 1.6 : 2.2 })
            });
        return new ol.style.Style({
          zIndex: meta.base ? 1 : 3,
          image: shape,
          text: new ol.style.Text({
            text: meta.glyph,
            font: meta.base ? 'bold 10px sans-serif' : 'bold 11px sans-serif',
            fill: new ol.style.Fill({ color: '#ffffff' })
          })
        });
      }
    });

    map.addLayer(unofficialStreetsLayer);
    map.addLayer(altRouteLayer);
    map.addLayer(occSegmentLayer);
    map.addLayer(gpsTrailLayer);
    map.addLayer(occLayer);
    map.addLayer(visitLayer);
    map.addLayer(routeObsLayer);
    map.addLayer(draftStreetLayer);
    map.addLayer(positionAccuracyLayer);

    var geojson = new ol.format.GeoJSON({
      dataProjection: 'EPSG:4326',
      featureProjection: 'EPSG:3857'
    });

    function isExtentValid(ext) {
      return ext && ext.length === 4 && isFinite(ext[0]) && isFinite(ext[2]);
    }

    map.on('singleclick', function (evt) {
      if (!state.picking && typeof map.forEachFeatureAtPixel === 'function') {
        var clicadaRouteObs = map.forEachFeatureAtPixel(evt.pixel, function (feat) { return feat; }, {
          layerFilter: function (layer) { return layer === routeObsLayer; },
          hitTolerance: 8
        });
        if (clicadaRouteObs && clicadaRouteObs.get && clicadaRouteObs.get('idCliente')) {
          postToRN({ type: 'ROUTE_OBS_CLICK', idCliente: clicadaRouteObs.get('idCliente') });
          return;
        }
        var clicadaVisita = map.forEachFeatureAtPixel(evt.pixel, function (feat) { return feat; }, {
          layerFilter: function (layer) { return layer === visitLayer; },
          hitTolerance: 10
        });
        if (clicadaVisita && clicadaVisita.get && clicadaVisita.get('visitaId')) {
          postToRN({ type: 'VISIT_CLICK', visitaId: clicadaVisita.get('visitaId') });
          return;
        }
        var clicadaOcc = map.forEachFeatureAtPixel(evt.pixel, function (feat) { return feat; }, {
          layerFilter: function (layer) { return layer === occLayer; },
          hitTolerance: 8
        });
        if (clicadaOcc) {
          var sub = typeof clicadaOcc.get === 'function' ? clicadaOcc.get('features') : null;
          if (sub && sub.length > 1) {
            var cGeom = clicadaOcc.getGeometry && clicadaOcc.getGeometry();
            if (cGeom && typeof cGeom.getCoordinates === 'function') {
              map.getView().animate({
                center: cGeom.getCoordinates(),
                zoom: Math.min((map.getView().getZoom() || 14) + 2, 19),
                duration: 260
              });
              return;
            }
          }
          var alvoOcc = sub && sub.length === 1 ? sub[0] : clicadaOcc;
          var occId = alvoOcc.get && alvoOcc.get('occId');
          if (occId) {
            postToRN({ type: 'OCC_CLICK', id: occId });
            return;
          }
        }
        var clicadaAlt = map.forEachFeatureAtPixel(evt.pixel, function (feat) { return feat; }, {
          layerFilter: function (layer) { return layer === altRouteLayer; },
          hitTolerance: 8
        });
        if (clicadaAlt && clicadaAlt.get && clicadaAlt.get('altId')) {
          postToRN({ type: 'ALT_ROUTE_CLICK', id: clicadaAlt.get('altId') });
          return;
        }
        var clicadaRua = map.forEachFeatureAtPixel(evt.pixel, function (feat) { return feat; }, {
          layerFilter: function (layer) { return layer === unofficialStreetsLayer; },
          hitTolerance: 10
        });
        if (clicadaRua && clicadaRua.get && clicadaRua.get('ruaId')) {
          postToRN({ type: 'UNOFFICIAL_STREET_CLICK', id: clicadaRua.get('ruaId') });
          return;
        }
      }
      var lonLat = ol.proj.toLonLat(evt.coordinate);
      postToRN({
        type: 'MAP_CLICK',
        lon: lonLat[0],
        lat: lonLat[1],
        // o zoom permite calcular a tolerância do toque em metros
        zoom: map.getView().getZoom()
      });
    });

    window.__handleRNMessage = function (msg) {
      if (!msg || !msg.type) return;

      if (msg.type === 'SET_NETWORK') {
        axisSource.clear();
        axisCasingSource.clear();
        var rawFeatures = msg.features || [];
        var olFeats = [];
        for (var i = 0; i < rawFeatures.length; i++) {
          try {
            var f = rawFeatures[i];
            olFeats.push(geojson.readFeature({
              type: 'Feature',
              geometry: f.geometry,
              properties: f.properties
            }));
          } catch (e) {}
        }
        axisSource.addFeatures(olFeats);
        axisCasingSource.addFeatures(olFeats);
        var ext = axisSource.getExtent();
        if (msg.fit !== false && isExtentValid(ext)) {
          map.getView().fit(ext, { padding: calcularPaddingFit(30), maxZoom: 15, duration: 300 });
        }
        postToRN({ type: 'NETWORK_RENDERED', count: olFeats.length });
      } else if (msg.type === 'SET_MARKERS') {
        markerSource.clear();
        var pts = msg.markers || [];
        for (var j = 0; j < pts.length; j++) {
          var p = pts[j];
          if (p.latitude == null || p.longitude == null) continue;
          var mf = new ol.Feature({
            geometry: new ol.geom.Point(ol.proj.fromLonLat([p.longitude, p.latitude])),
            kind: p.tipo,
            rotulo: p.rotulo
          });
          markerSource.addFeature(mf);
        }
      } else if (msg.type === 'SET_POSITION') {
        positionSource.clear();
        positionAccuracySource.clear();
        if (msg.position && isFinite(msg.position.longitude) && isFinite(msg.position.latitude)) {
          var isSim = msg.position.simulado === true;
          positionSource.addFeature(geojson.readFeature({ type: 'Feature', properties: { simulado: isSim },
            geometry: { type: 'Point', coordinates: [msg.position.longitude, msg.position.latitude] } }));
          if (!isSim) {
            var posCoord = ol.proj.fromLonLat([msg.position.longitude, msg.position.latitude]);
            positionAccuracySource.addFeature(new ol.Feature({
              geometry: new ol.geom.Point(posCoord),
              tipo: 'halo'
            }));
            var precM = Number(msg.position.precisao);
            if (isFinite(precM) && precM > 0 && ol.geom && typeof ol.geom.Circle === 'function') {
              var latRad = msg.position.latitude * Math.PI / 180;
              var raio3857 = Math.min(350, precM) / Math.max(0.25, Math.cos(latRad));
              positionAccuracySource.addFeature(new ol.Feature({
                geometry: new ol.geom.Circle(posCoord, raio3857),
                tipo: 'accuracy'
              }));
            }
          }
        }
      } else if (msg.type === 'SET_ROUTE') {
        routeSource.clear();
        var segments = msg.segments && msg.segments.length ? msg.segments : [{ geometry: msg.geometry }];
        for (var ri = 0; ri < segments.length; ri++) {
          var segment = segments[ri];
          var geom = segment.geometry;
          if (!geom || !geom.coordinates || geom.coordinates.length < 2) continue;
          var rf = geojson.readFeature({ type: 'Feature', properties: {
            cor: segment.cor, retorno: segment.retorno, visivel: segment.visivel,
            situacao: segment.situacao, indice: segment.indice
          }, geometry: geom });
          routeSource.addFeature(rf);
        }
        var rExt = routeSource.getExtent();
        if (msg.fit !== false && isExtentValid(rExt)) {
          map.getView().fit(rExt, { padding: calcularPaddingFit(55), maxZoom: 18, duration: 500 });
        }
      } else if (msg.type === 'CENTER_POINT') {
        if (msg.lon != null && msg.lat != null) {
          var vw = map.getView();
          var targetZoom = Math.max(vw.getZoom() || 15, 17);
          var olPt = ol.proj.fromLonLat([msg.lon, msg.lat]);
          var alvoCentro = olPt;
          if (state.bottomInsetPx > 0 && typeof vw.getResolutionForZoom === 'function') {
            var resTarget = vw.getResolutionForZoom(targetZoom);
            if (isFinite(resTarget)) {
              alvoCentro = [olPt[0], olPt[1] - (state.bottomInsetPx / 2) * resTarget];
            }
          }
          vw.animate({
            center: alvoCentro,
            zoom: targetZoom,
            duration: 450
          });
        }
      } else if (msg.type === 'SET_VIEWPORT_INSETS') {
        state.bottomInsetPx = Math.max(0, Number(msg.bottomInsetPx) || 0);
      } else if (msg.type === 'RESIZE_MAP') {
        map.updateSize();
      } else if (msg.type === 'FIT_NETWORK') {
        var nExt = axisSource.getExtent();
        if (isExtentValid(nExt)) {
          map.getView().fit(nExt, { padding: calcularPaddingFit(30), maxZoom: 15, duration: 450 });
        }
      } else if (msg.type === 'FIT_ROUTE') {
        var rtExt = routeSource.getExtent();
        if (isExtentValid(rtExt)) {
          map.getView().fit(rtExt, { padding: calcularPaddingFit(55), maxZoom: 18, duration: 450 });
        }
      } else if (msg.type === 'SET_BASEMAP') {
        aplicarCamadaBase(msg.mode);
      } else if (msg.type === 'SET_PICKING') {
        state.picking = !!msg.picking;
        atualizarClassePickingMapa(state.picking);
      } else if (msg.type === 'SET_ALT_ROUTES') {
        altRouteSource.clear();
        var alts = msg.altRoutes || [];
        for (var ai = 0; ai < alts.length; ai++) {
          var alt = alts[ai];
          if (!alt || !alt.geometry || !alt.geometry.coordinates || alt.geometry.coordinates.length < 2) continue;
          altRouteSource.addFeature(geojson.readFeature({
            type: 'Feature',
            properties: { altId: alt.id },
            geometry: alt.geometry
          }));
        }
      } else if (msg.type === 'SET_HIGHLIGHT_SEGMENTS') {
        occSegmentSource.clear();
        var hSegs = msg.segments || [];
        for (var hi = 0; hi < hSegs.length; hi++) {
          var hs = hSegs[hi];
          if (!hs || !hs.geometry) continue;
          if (hs.geometry.type === 'Point' && Array.isArray(hs.geometry.coordinates) && hs.geometry.coordinates.length >= 2) {
            occSegmentSource.addFeature(geojson.readFeature({
              type: 'Feature',
              properties: { classificacao: hs.classificacao || 'informativo' },
              geometry: hs.geometry
            }));
            continue;
          }
          if (!hs.geometry.coordinates || hs.geometry.coordinates.length < 2) continue;
          occSegmentSource.addFeature(geojson.readFeature({
            type: 'Feature',
            properties: { classificacao: hs.classificacao || 'informativo' },
            geometry: hs.geometry
          }));
        }
      } else if (msg.type === 'SET_UNOFFICIAL_STREETS') {
        state.unofficialStreets = msg.streets || [];
        unofficialStreetsSource.clear();
        for (var usi = 0; usi < state.unofficialStreets.length; usi++) {
          var ust = state.unofficialStreets[usi];
          var ug = ust && (ust.geometria || ust.geometry);
          if (!ug || !Array.isArray(ug.coordinates)) continue;
          if (ug.type === 'LineString' && ug.coordinates.length < 2) continue;
          if (ug.type === 'MultiLineString' && !ug.coordinates.length) continue;
          unofficialStreetsSource.addFeature(geojson.readFeature({
            type: 'Feature',
            properties: { ruaId: ust.id, nome: ust.nome || '' },
            geometry: ug
          }));
        }
      } else if (msg.type === 'SET_DRAFT_STREET') {
        state.draftStreetVertices = msg.vertices || [];
        state.draftStreetGeometry = msg.geometry || null;
        draftStreetSource.clear();
        if (state.draftStreetGeometry && Array.isArray(state.draftStreetGeometry.coordinates) && state.draftStreetGeometry.coordinates.length) {
          draftStreetSource.addFeature(geojson.readFeature({
            type: 'Feature',
            geometry: state.draftStreetGeometry
          }));
          if (state.draftStreetGeometry.type === 'LineString' && state.draftStreetGeometry.coordinates.length >= 2) {
            draftStreetSource.addFeature(new ol.Feature({
              geometry: new ol.geom.Point(ol.proj.fromLonLat(state.draftStreetGeometry.coordinates[0]))
            }));
            draftStreetSource.addFeature(new ol.Feature({
              geometry: new ol.geom.Point(ol.proj.fromLonLat(state.draftStreetGeometry.coordinates[state.draftStreetGeometry.coordinates.length - 1]))
            }));
          }
          if (msg.fit) {
            var dsExt = draftStreetSource.getExtent();
            if (isExtentValid(dsExt)) {
              map.getView().fit(dsExt, { padding: calcularPaddingFit(56), maxZoom: 18, duration: 340 });
            }
          }
        } else {
          var dPts = state.draftStreetVertices;
          if (dPts.length >= 2) {
            draftStreetSource.addFeature(geojson.readFeature({
              type: 'Feature',
              geometry: { type: 'LineString', coordinates: dPts }
            }));
          }
          for (var dpi = 0; dpi < dPts.length; dpi++) {
            draftStreetSource.addFeature(new ol.Feature({
              geometry: new ol.geom.Point(ol.proj.fromLonLat(dPts[dpi]))
            }));
          }
        }
      } else if (msg.type === 'SET_OCCURRENCES') {
        state.occurrences = msg.occurrences || [];
        occSource.clear();
        var occs = filtrarOcorrenciasVisiveis(state.occurrences);
        for (var oi = 0; oi < occs.length; oi++) {
          var occ = occs[oi];
          var occLoc = (occ && occ.localizacao) || occ;
          if (!occ || occLoc.latitude == null || occLoc.longitude == null) continue;
          var of = new ol.Feature({
            geometry: new ol.geom.Point(ol.proj.fromLonLat([occLoc.longitude, occLoc.latitude])),
            occId: occ.id,
            categoria: occ.categoria,
            classificacao: occ.classificacao
          });
          occSource.addFeature(of);
        }
      } else if (msg.type === 'SET_OCC_FILTER') {
        state.occCategoryFilter = msg.categoria || null;
        occSource.clear();
        var occsFilt = filtrarOcorrenciasVisiveis(state.occurrences);
        for (var ofi = 0; ofi < occsFilt.length; ofi++) {
          var occF = occsFilt[ofi];
          var occFLoc = (occF && occF.localizacao) || occF;
          if (!occF || occFLoc.latitude == null || occFLoc.longitude == null) continue;
          occSource.addFeature(new ol.Feature({
            geometry: new ol.geom.Point(ol.proj.fromLonLat([occFLoc.longitude, occFLoc.latitude])),
            occId: occF.id,
            categoria: occF.categoria,
            classificacao: occF.classificacao
          }));
        }
      } else if (msg.type === 'SET_VISITS') {
        visitSource.clear();
        var visits = msg.visits || [];
        for (var vi = 0; vi < visits.length; vi++) {
          var vs = visits[vi];
          if (!vs || vs.latitude == null || vs.longitude == null) continue;
          visitSource.addFeature(new ol.Feature({
            geometry: new ol.geom.Point(ol.proj.fromLonLat([vs.longitude, vs.latitude])),
            visitaId: vs.id,
            status: vs.status || 'planejada',
            planejada: vs.planejada !== false,
            nome: vs.nome || ''
          }));
        }
      } else if (msg.type === 'SET_SHOW_OCCURRENCES') {
        state.showOccurrences = msg.show !== false;
        if (typeof occLayer.setVisible === 'function') occLayer.setVisible(state.showOccurrences);
        else occLayer.visible = state.showOccurrences;
      } else if (msg.type === 'SET_GPS_TRAIL') {
        gpsTrailSource.clear();
        if (msg.geometry && msg.geometry.coordinates && msg.geometry.coordinates.length >= 2) {
          gpsTrailSource.addFeature(geojson.readFeature({
            type: 'Feature',
            properties: { tipo: 'GPS' },
            geometry: msg.geometry
          }));
        }
      } else if (msg.type === 'SET_ROUTE_OBS') {
        routeObsSource.clear();
        var rObs = msg.observations || [];
        for (var roi = 0; roi < rObs.length; roi++) {
          var ro = rObs[roi];
          if (!ro || ro.latitude == null || ro.longitude == null) continue;
          routeObsSource.addFeature(new ol.Feature({
            geometry: new ol.geom.Point(ol.proj.fromLonLat([ro.longitude, ro.latitude])),
            idCliente: ro.idCliente,
            status: ro.status
          }));
        }
      }
    };

    postToRN({ type: 'MAP_READY', engine: 'openlayers' });
    return;
  }

  // =========================================================================
  // MODO 2: Fallback Canvas 2D Offline (caso o aparelho esteja sem internet
  // para baixar o script do OpenLayers)
  // =========================================================================
  document.getElementById('map').style.display = 'none';
  var canvas = document.getElementById('fallback-canvas');
  canvas.style.display = 'block';
  var ctx = canvas.getContext('2d');

  var view = {
    centerLon: -46.525,
    centerLat: -23.665,
    scale: 18000 // pixels por grau de longitude
  };

  // Mesma faixa e a mesma relação zoom × resolução do OpenLayers 10, para que
  // o fallback não invente uma escala incompatível com o mapa vetorial.
  var ZOOM_MIN = 5, ZOOM_MAX = 22;
  var ESCALA_BASE = 111319.49079327358 / 156543.03392804097;

  function zoomDaEscala(escala) {
    return Math.log(escala / ESCALA_BASE) / Math.LN2;
  }

  function escalaDoZoom(zoom) {
    return ESCALA_BASE * Math.pow(2, zoom);
  }

  function limitarEscala(escala) {
    var z = zoomDaEscala(escala);
    if (!isFinite(z)) return escala;
    return escalaDoZoom(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)));
  }

  function geometryLines(geometry) {
    if (!geometry) return [];
    return geometry.type === 'MultiLineString' ? geometry.coordinates :
      geometry.type === 'LineString' ? [geometry.coordinates] : [];
  }

  function fitGeometries(geometries) {
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var gi = 0; gi < geometries.length; gi++) {
      var lines = geometryLines(geometries[gi]);
      for (var li = 0; li < lines.length; li++) {
        for (var pi = 0; pi < lines[li].length; pi++) {
          var point = lines[li][pi];
          if (!isFinite(point[0]) || !isFinite(point[1])) continue;
          minX = Math.min(minX, point[0]); maxX = Math.max(maxX, point[0]);
          minY = Math.min(minY, point[1]); maxY = Math.max(maxY, point[1]);
        }
      }
    }
    if (!isFinite(minX)) return;
    var bottomPad = Math.max(0, Number(state.bottomInsetPx) || 0);
    view.scale = limitarEscala(Math.min(
      Math.max(1, window.innerWidth - 110) / Math.max(maxX - minX, 0.0001),
      Math.max(1, window.innerHeight - 110 - bottomPad) / Math.max(maxY - minY, 0.0001)));
    view.centerLon = (minX + maxX) / 2;
    view.centerLat = (minY + maxY) / 2 - (bottomPad > 0 ? (bottomPad / 2) / view.scale : 0);
  }

  function routeGeometries() {
    return state.segments.length ? state.segments.map(function (t) { return t.geometry; }) : [state.routeGeometry];
  }

  function resize() {
    canvas.width = window.innerWidth * (window.devicePixelRatio || 1);
    canvas.height = window.innerHeight * (window.devicePixelRatio || 1);
    draw();
  }
  window.addEventListener('resize', resize);

  function lonLatToXY(lon, lat) {
    var dpr = window.devicePixelRatio || 1;
    var cx = canvas.width / 2;
    var cy = canvas.height / 2;
    var x = cx + (lon - view.centerLon) * view.scale * dpr;
    var y = cy - (lat - view.centerLat) * view.scale * dpr;
    return [x, y];
  }

  function xyToLonLat(x, y) {
    var dpr = window.devicePixelRatio || 1;
    var cx = canvas.width / 2;
    var cy = canvas.height / 2;
    var lon = view.centerLon + (x * dpr - cx) / (view.scale * dpr);
    var lat = view.centerLat - (y * dpr - cy) / (view.scale * dpr);
    return [lon, lat];
  }

  function drawRing(coords) {
    if (!coords || coords.length < 2) return;
    var p0 = lonLatToXY(coords[0][0], coords[0][1]);
    ctx.moveTo(p0[0], p0[1]);
    for (var i = 1; i < coords.length; i++) {
      var p = lonLatToXY(coords[i][0], coords[i][1]);
      ctx.lineTo(p[0], p[1]);
    }
  }

  function draw() {
    var dpr = window.devicePixelRatio || 1;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Casca branca
    ctx.beginPath();
    for (var i = 0; i < state.features.length; i++) {
      var g = state.features[i].geometry;
      if (!g) continue;
      if (g.type === 'LineString') drawRing(g.coordinates);
      else if (g.type === 'MultiLineString') {
        for (var r = 0; r < g.coordinates.length; r++) drawRing(g.coordinates[r]);
      }
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 3.4 * dpr;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Núcleo oficial
    ctx.beginPath();
    for (var i2 = 0; i2 < state.features.length; i2++) {
      var f = state.features[i2];
      if (Number(f.properties && f.properties.COD_LOG) === 0) continue;
      var g2 = f.geometry;
      if (!g2) continue;
      if (g2.type === 'LineString') drawRing(g2.coordinates);
      else if (g2.type === 'MultiLineString') {
        for (var r2 = 0; r2 < g2.coordinates.length; r2++) drawRing(g2.coordinates[r2]);
      }
    }
    ctx.strokeStyle = '#4d5f73';
    ctx.lineWidth = 1.6 * dpr;
    ctx.stroke();

    // Núcleo não oficial: mesma cor e tracejado do OpenLayers.
    ctx.beginPath();
    for (var ui = 0; ui < state.features.length; ui++) {
      var uf = state.features[ui];
      if (Number(uf.properties && uf.properties.COD_LOG) !== 0) continue;
      var ul = geometryLines(uf.geometry);
      for (var uj = 0; uj < ul.length; uj++) drawRing(ul[uj]);
    }
    ctx.strokeStyle = '#c2620d'; ctx.lineWidth = 1.7 * dpr;
    ctx.setLineDash([4 * dpr, 3 * dpr]); ctx.stroke(); ctx.setLineDash([]);

    // Rotas alternativas não selecionadas (tracejado discreto)
    for (var ari = 0; ari < state.altRoutes.length; ari++) {
      var altItem = state.altRoutes[ari];
      if (!altItem || !altItem.geometry) continue;
      var altLines = geometryLines(altItem.geometry);
      ctx.setLineDash([10 * dpr, 6 * dpr]);
      for (var al = 0; al < altLines.length; al++) {
        ctx.beginPath(); drawRing(altLines[al]);
        ctx.strokeStyle = 'rgba(100,116,139,0.75)';
        ctx.lineWidth = 4 * dpr;
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);

    // Ruas não oficiais registradas localmente (apenas visual/exportação)
    for (var uri = 0; uri < state.unofficialStreets.length; uri++) {
      var uItem = state.unofficialStreets[uri];
      if (!uItem || !uItem.geometria) continue;
      var uLines = geometryLines(uItem.geometria);
      for (var ul2 = 0; ul2 < uLines.length; ul2++) {
        ctx.beginPath(); drawRing(uLines[ul2]);
        ctx.strokeStyle = 'rgba(255,255,255,0.92)';
        ctx.lineWidth = 5 * dpr;
        ctx.stroke();
        ctx.setLineDash([8 * dpr, 5 * dpr]);
        ctx.beginPath(); drawRing(uLines[ul2]);
        ctx.strokeStyle = '#0d9488';
        ctx.lineWidth = 2.8 * dpr;
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // Segmentos ou pontos destacados por ocorrências
    for (var hsi = 0; hsi < state.highlightSegments.length; hsi++) {
      var hSeg = state.highlightSegments[hsi];
      if (!hSeg || !hSeg.geometry) continue;
      if (hSeg.geometry.type === 'Point' && Array.isArray(hSeg.geometry.coordinates)) {
        var hPt = lonLatToXY(hSeg.geometry.coordinates[0], hSeg.geometry.coordinates[1]);
        ctx.beginPath();
        ctx.arc(hPt[0], hPt[1], 16 * dpr, 0, Math.PI * 2);
        ctx.strokeStyle = corOcorrencia(hSeg.classificacao);
        ctx.lineWidth = 2.5 * dpr;
        ctx.stroke();
        continue;
      }
      var hLines = geometryLines(hSeg.geometry);
      for (var hl = 0; hl < hLines.length; hl++) {
        ctx.beginPath(); drawRing(hLines[hl]);
        ctx.strokeStyle = corOcorrencia(hSeg.classificacao);
        ctx.lineWidth = 6 * dpr;
        ctx.stroke();
      }
    }

    // Trilha GPS real percorrida (nunca substitui a rota calculada)
    if (state.gpsTrailGeometry && state.gpsTrailGeometry.coordinates) {
      var gpsLines = geometryLines(state.gpsTrailGeometry);
      ctx.setLineDash([8 * dpr, 6 * dpr]);
      for (var gl = 0; gl < gpsLines.length; gl++) {
        ctx.beginPath(); drawRing(gpsLines[gl]);
        ctx.strokeStyle = '#047857';
        ctx.lineWidth = 3.5 * dpr;
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // Um desenho por perna: ocultar nunca modifica a geometria da rota.
    var segments = state.segments.length ? state.segments : [{ geometry: state.routeGeometry }];
    for (var si = 0; si < segments.length; si++) {
      var segment = segments[si];
      var style = estiloTrecho(segment);
      if (!style.visivel || !segment.geometry) continue;
      var rc = segment.geometry.coordinates;
      var styles = [
        { color: style.haloCor, width: style.halo * dpr },
        { color: style.contornoCor, width: style.contorno * dpr },
        { color: style.nucleoCor, width: style.nucleo * dpr }
      ];
      ctx.setLineDash(style.dash.map(function (v) { return v * dpr; }));
      for (var s = 0; s < styles.length; s++) {
        ctx.beginPath(); drawRing(rc);
        ctx.strokeStyle = styles[s].color; ctx.lineWidth = styles[s].width; ctx.stroke();
      }
    }
    ctx.setLineDash([]); ctx.globalAlpha = 1;

    // Prévia de rua não oficial selecionada no mapa
    if (state.draftStreetGeometry && state.draftStreetGeometry.coordinates && state.draftStreetGeometry.coordinates.length) {
      var dsLines = geometryLines(state.draftStreetGeometry);
      for (var dsl = 0; dsl < dsLines.length; dsl++) {
        ctx.beginPath(); drawRing(dsLines[dsl]);
        ctx.strokeStyle = 'rgba(6,182,212,0.34)'; ctx.lineWidth = 12 * dpr; ctx.stroke();
        ctx.beginPath(); drawRing(dsLines[dsl]);
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 7 * dpr; ctx.stroke();
        ctx.beginPath(); drawRing(dsLines[dsl]);
        ctx.strokeStyle = '#0d9488'; ctx.lineWidth = 4.2 * dpr; ctx.stroke();
      }
      if (state.draftStreetGeometry.type === 'LineString' && state.draftStreetGeometry.coordinates.length >= 2) {
        var c0 = lonLatToXY(state.draftStreetGeometry.coordinates[0][0], state.draftStreetGeometry.coordinates[0][1]);
        var cN = lonLatToXY(state.draftStreetGeometry.coordinates[state.draftStreetGeometry.coordinates.length - 1][0], state.draftStreetGeometry.coordinates[state.draftStreetGeometry.coordinates.length - 1][1]);
        for (var dci = 0; dci < 2; dci++) {
          var cp = dci === 0 ? c0 : cN;
          ctx.beginPath(); ctx.arc(cp[0], cp[1], 5.5 * dpr, 0, Math.PI * 2);
          ctx.fillStyle = '#0f766e'; ctx.fill();
          ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2 * dpr; ctx.stroke();
        }
      }
    } else if (state.draftStreetVertices && state.draftStreetVertices.length) {
      if (state.draftStreetVertices.length >= 2) {
        ctx.setLineDash([6 * dpr, 4 * dpr]);
        ctx.beginPath(); drawRing(state.draftStreetVertices);
        ctx.strokeStyle = '#0d9488';
        ctx.lineWidth = 3 * dpr;
        ctx.stroke();
        ctx.setLineDash([]);
      }
      for (var dv = 0; dv < state.draftStreetVertices.length; dv++) {
        var dvPt = lonLatToXY(state.draftStreetVertices[dv][0], state.draftStreetVertices[dv][1]);
        ctx.beginPath();
        ctx.arc(dvPt[0], dvPt[1], 5.5 * dpr, 0, Math.PI * 2);
        ctx.fillStyle = '#0f766e';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2 * dpr;
        ctx.stroke();
      }
    }

    // Marcadores
    for (var m = 0; m < state.markers.length; m++) {
      var mk = state.markers[m];
      if (mk.latitude == null || mk.longitude == null) continue;
      var pt = lonLatToXY(mk.longitude, mk.latitude);
      var col = mk.tipo === 'origem' ? '#2ea043' : mk.tipo === 'destino' ? '#f85149' : '#045127';
      ctx.beginPath();
      ctx.arc(pt[0], pt[1], 10 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();
      ctx.lineWidth = 2.5 * dpr;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold ' + Math.round(11 * dpr) + 'px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(mk.rotulo || '', pt[0], pt[1]);
    }
    if (state.visits && state.visits.length) {
      for (var passBase = 0; passBase < 2; passBase++) {
        for (var vi = 0; vi < state.visits.length; vi++) {
          var vs = state.visits[vi];
          if (!vs || vs.latitude == null || vs.longitude == null) continue;
          var vMeta = metaVisualVisita(vs.status, vs.planejada);
          if ((passBase === 0 && !vMeta.base) || (passBase === 1 && vMeta.base)) continue;
          var vp = lonLatToXY(vs.longitude, vs.latitude);
          var vr = (vMeta.base ? 7 : 10) * dpr;
          ctx.beginPath();
          ctx.moveTo(vp[0], vp[1] - vr);
          ctx.lineTo(vp[0] + vr, vp[1]);
          ctx.lineTo(vp[0], vp[1] + vr);
          ctx.lineTo(vp[0] - vr, vp[1]);
          ctx.lineTo(vp[0], vp[1] - vr);
          ctx.fillStyle = vMeta.fill;
          ctx.fill();
          ctx.lineWidth = (vMeta.base ? 1.5 : 2) * dpr;
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold ' + Math.round((vMeta.base ? 9 : 10) * dpr) + 'px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(vMeta.glyph, vp[0], vp[1]);
        }
      }
    }
    if (state.position) {
      var np = lonLatToXY(state.position.longitude, state.position.latitude);
      var isSimCanvas = state.position.simulado === true;
      if (!isSimCanvas) {
        var precCanvas = Number(state.position.precisao);
        if (isFinite(precCanvas) && precCanvas > 0) {
          var degRadius = precCanvas / (111320 * Math.max(0.25, Math.cos(state.position.latitude * Math.PI / 180)));
          var rAccPx = Math.min(85 * dpr, Math.max(14 * dpr, degRadius * view.scale * dpr));
          ctx.beginPath(); ctx.arc(np[0], np[1], rAccPx, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(14, 165, 233, 0.16)'; ctx.fill();
          ctx.strokeStyle = 'rgba(2, 132, 199, 0.45)'; ctx.lineWidth = 1.5 * dpr; ctx.stroke();
        }
        ctx.beginPath(); ctx.arc(np[0], np[1], 14 * dpr, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(14, 165, 233, 0.25)'; ctx.fill();
      }
      ctx.beginPath(); ctx.arc(np[0], np[1], (isSimCanvas ? 7 : 8.5) * dpr, 0, Math.PI * 2);
      ctx.fillStyle = isSimCanvas ? '#7c3aed' : '#0ea5e9'; ctx.fill();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = (isSimCanvas ? 2.5 : 3) * dpr; ctx.stroke();
    }
    if (state.routeObservations && state.routeObservations.length) {
      for (var cro = 0; cro < state.routeObservations.length; cro++) {
        var rObsItem = state.routeObservations[cro];
        if (!rObsItem || rObsItem.latitude == null || rObsItem.longitude == null) continue;
        var roPt = lonLatToXY(rObsItem.longitude, rObsItem.latitude);
        ctx.beginPath();
        ctx.arc(roPt[0], roPt[1], 8 * dpr, 0, Math.PI * 2);
        ctx.fillStyle = rObsItem.status === 'CONCLUIDA' ? '#15803d' : rObsItem.status === 'REABERTA' ? '#b45309' : '#1d4ed8';
        ctx.fill();
        ctx.lineWidth = 2 * dpr;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
      }
    }
    var occsCanvas = state.showOccurrences ? filtrarOcorrenciasVisiveis(state.occurrences) : [];
    if (occsCanvas.length) {
      for (var oci = 0; oci < occsCanvas.length; oci++) {
        var oc = occsCanvas[oci];
        var ocLoc = (oc && oc.localizacao) || oc;
        if (!oc || ocLoc.latitude == null || ocLoc.longitude == null) continue;
        var op = lonLatToXY(ocLoc.longitude, ocLoc.latitude);
        ctx.beginPath();
        ctx.arc(op[0], op[1], 10 * dpr, 0, Math.PI * 2);
        ctx.fillStyle = corOcorrencia(oc.classificacao);
        ctx.fill();
        ctx.lineWidth = 2.2 * dpr;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold ' + Math.round(11 * dpr) + 'px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(glifoCategoria(oc.categoria), op[0], op[1]);
      }
    }
  }

  // Zoom ancorado no ponteiro: o ponto geográfico sob o dedo/cursor não anda.
  function zoomAt(clientX, clientY, fator) {
    if (!isFinite(clientX) || !isFinite(clientY) || !fator || fator <= 0) return false;
    var alvo = limitarEscala(view.scale * fator);
    if (!isFinite(alvo) || Math.abs(alvo - view.scale) < 1e-9) return false;
    var ancora = xyToLonLat(clientX, clientY);
    view.scale = alvo;
    var dpr = window.devicePixelRatio || 1;
    view.centerLon = ancora[0] - (clientX * dpr - canvas.width / 2) / (view.scale * dpr);
    view.centerLat = ancora[1] + (clientY * dpr - canvas.height / 2) / (view.scale * dpr);
    draw();
    return true;
  }

  canvas.addEventListener('wheel', function (e) {
    if (!e.deltaY) return;
    if (e.preventDefault) e.preventDefault();
    zoomAt(e.clientX, e.clientY, Math.pow(2, -e.deltaY / 400));
  }, { passive: false });

  canvas.addEventListener('dblclick', function (e) {
    if (e.preventDefault) e.preventDefault();
    zoomAt(e.clientX, e.clientY, 2);
  });

  var ponteiros = {};
  var toque = null;       // arrastar/soltar com um dedo
  var pinca = null;       // dois dedos: distância e centro anteriores
  var ultimoToque = null; // duplo toque no mesmo ponto para aproximar

  function ponteirosAtivos() {
    var lista = [];
    for (var id in ponteiros) if (ponteiros.hasOwnProperty(id)) lista.push(ponteiros[id]);
    return lista;
  }
  function distanciaEntre(a, b) { return Math.hypot(b.x - a.x, b.y - a.y); }
  function centroEntre(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }

  function iniciarPinca() {
    var lista = ponteirosAtivos();
    if (lista.length < 2) { pinca = null; return; }
    pinca = { distancia: distanciaEntre(lista[0], lista[1]), centro: centroEntre(lista[0], lista[1]) };
    ultimoToque = null;
  }

  canvas.addEventListener('pointerdown', function (e) {
    var id = e.pointerId == null ? 'default' : e.pointerId;
    ponteiros[id] = { x: e.clientX, y: e.clientY };
    if (canvas.setPointerCapture) { try { canvas.setPointerCapture(id); } catch (erro) {} }
    if (ponteirosAtivos().length === 1) {
      toque = { x: e.clientX, y: e.clientY, moved: false };
      pinca = null;
    } else {
      toque = null;
      iniciarPinca();
    }
  });

  canvas.addEventListener('pointermove', function (e) {
    var id = e.pointerId == null ? 'default' : e.pointerId;
    if (!ponteiros[id]) {
      if (!toque) return;
      id = 'default';
      ponteiros[id] = { x: toque.x, y: toque.y };
    }
    ponteiros[id] = { x: e.clientX, y: e.clientY };

    if (pinca) {
      var lista = ponteirosAtivos();
      if (lista.length < 2) return;
      var centro = centroEntre(lista[0], lista[1]);
      var distancia = distanciaEntre(lista[0], lista[1]);
      if (pinca.distancia > 0 && distancia > 0) {
        var anterior = pinca;
        pinca = { distancia: distancia, centro: centro };
        zoomAt(centro.x, centro.y, distancia / anterior.distancia);
        view.centerLon -= (centro.x - anterior.centro.x) / view.scale;
        view.centerLat += (centro.y - anterior.centro.y) / view.scale;
        draw();
      }
      return;
    }
    if (!toque) return;
    var dx = e.clientX - toque.x;
    var dy = e.clientY - toque.y;
    if (Math.hypot(dx, dy) > 6) toque.moved = true;
    if (toque.moved) {
      ultimoToque = null;
      view.centerLon -= dx / view.scale;
      view.centerLat += dy / view.scale;
      toque.x = e.clientX;
      toque.y = e.clientY;
      draw();
    }
  });

  function encerrarPonteiro(e) {
    var id = e.pointerId == null ? 'default' : e.pointerId;
    delete ponteiros[id];
    if (pinca) {
      pinca = null;
      toque = null;
      if (ponteirosAtivos().length === 1) {
        var restante = ponteirosAtivos()[0];
        toque = { x: restante.x, y: restante.y, moved: true };
      }
      return;
    }
    if (toque && !toque.moved) {
      var agora = Date.now();
      var mesmoPonto = ultimoToque &&
        Math.hypot(e.clientX - ultimoToque.x, e.clientY - ultimoToque.y) <= 24;
      var intervaloDuplo = ultimoToque && (agora - ultimoToque.t) >= 20 && (agora - ultimoToque.t) <= 320;
      if (e.pointerType === 'touch' && mesmoPonto && intervaloDuplo) {
        ultimoToque = null;
        toque = null;
        zoomAt(e.clientX, e.clientY, 2);
        return;
      }
      if (e.pointerType === 'touch') {
        ultimoToque = { x: e.clientX, y: e.clientY, t: agora };
      }
      var ll = xyToLonLat(e.clientX, e.clientY);
      if (!state.picking && state.visits && state.visits.length) {
        var hitVisit = null;
        var hitVDist = Infinity;
        var dprV = window.devicePixelRatio || 1;
        for (var hv = 0; hv < state.visits.length; hv++) {
          var cv = state.visits[hv];
          if (!cv || cv.latitude == null || cv.longitude == null) continue;
          var ptV = lonLatToXY(cv.longitude, cv.latitude);
          var distVPx = Math.hypot(ptV[0] / dprV - e.clientX, ptV[1] / dprV - e.clientY);
          if (distVPx <= 15 && distVPx < hitVDist) {
            hitVDist = distVPx;
            hitVisit = cv;
          }
        }
        if (hitVisit) {
          postToRN({ type: 'VISIT_CLICK', visitaId: hitVisit.id });
          toque = null;
          return;
        }
      }
      var occsHitList = state.showOccurrences ? filtrarOcorrenciasVisiveis(state.occurrences) : [];
      if (!state.picking && occsHitList.length) {
        var hitOcc = null;
        var hitDist = Infinity;
        var dprClick = window.devicePixelRatio || 1;
        for (var ho = 0; ho < occsHitList.length; ho++) {
          var cand = occsHitList[ho];
          var candLoc = (cand && cand.localizacao) || cand;
          if (!cand || candLoc.latitude == null || candLoc.longitude == null) continue;
          var ptOcc = lonLatToXY(candLoc.longitude, candLoc.latitude);
          var distPx = Math.hypot(ptOcc[0] / dprClick - e.clientX, ptOcc[1] / dprClick - e.clientY);
          if (distPx <= 16 && distPx < hitDist) {
            hitDist = distPx;
            hitOcc = cand;
          }
        }
        if (hitOcc) {
          postToRN({ type: 'OCC_CLICK', id: hitOcc.id });
          toque = null;
          return;
        }
      }
      postToRN({
        type: 'MAP_CLICK',
        lon: ll[0],
        lat: ll[1],
        zoom: zoomDaEscala(view.scale)
      });
    }
    toque = null;
  }

  canvas.addEventListener('pointerup', encerrarPonteiro);
  canvas.addEventListener('pointercancel', function (e) {
    var id = e.pointerId == null ? 'default' : e.pointerId;
    delete ponteiros[id];
    pinca = null;
    toque = null;
  });

  // Controles +/− com a mesma aparência do .ol-zoom, disponíveis sem CDN.
  var caixaZoom = document.getElementById('fallback-zoom');
  if (caixaZoom && caixaZoom !== canvas && caixaZoom.querySelectorAll) {
    caixaZoom.hidden = false;
    caixaZoom.style.display = 'flex';
    var passos = [['#fallback-zoom-in', 2], ['#fallback-zoom-out', 0.5]];
    for (var pz = 0; pz < passos.length; pz++) {
      var botao = document.querySelector(passos[pz][0]);
      if (!botao) continue;
      (function (fator) {
        botao.addEventListener('click', function (e) {
          if (e && e.preventDefault) e.preventDefault();
          zoomAt(window.innerWidth / 2, window.innerHeight / 2, fator);
        });
      })(passos[pz][1]);
    }
  }

  window.__handleRNMessage = function (msg) {
    if (!msg || !msg.type) return;
    if (msg.type === 'SET_NETWORK') {
      state.features = msg.features || [];
      if (msg.fit !== false) fitGeometries(state.features.map(function (f) { return f.geometry; }));
      draw();
      postToRN({ type: 'NETWORK_RENDERED', count: state.features.length });
    } else if (msg.type === 'SET_MARKERS') {
      state.markers = msg.markers || [];
      draw();
    } else if (msg.type === 'SET_POSITION') {
      state.position = msg.position && isFinite(msg.position.longitude) && isFinite(msg.position.latitude) ? msg.position : null;
      draw();
    } else if (msg.type === 'SET_ROUTE') {
      state.routeGeometry = msg.geometry || null;
      state.segments = msg.segments || [];
      if (msg.fit !== false) fitGeometries(routeGeometries());
      draw();
    } else if (msg.type === 'RESIZE_MAP') {
      resize();
    } else if (msg.type === 'FIT_NETWORK') {
      fitGeometries(state.features.map(function (f) { return f.geometry; })); draw();
    } else if (msg.type === 'FIT_ROUTE') {
      fitGeometries(routeGeometries()); draw();
    } else if (msg.type === 'CENTER_POINT') {
      if (msg.lon != null && msg.lat != null) {
        // Mesmo critério do OpenLayers: centralizar aproxima até o zoom 17,
        // sem afastar quem já está mais perto.
        if (zoomDaEscala(view.scale) < 17) view.scale = escalaDoZoom(17);
        var bottomPadC = Math.max(0, Number(state.bottomInsetPx) || 0);
        view.centerLon = msg.lon;
        view.centerLat = msg.lat - (bottomPadC > 0 ? (bottomPadC / 2) / view.scale : 0);
        draw();
      }
    } else if (msg.type === 'SET_VIEWPORT_INSETS') {
      state.bottomInsetPx = Math.max(0, Number(msg.bottomInsetPx) || 0);
    } else if (msg.type === 'SET_BASEMAP') {
      var proximoBase = normalizarCamadaBase(msg.mode);
      state.basemapMode = proximoBase;
      if (proximoBase === CAMADA_SATELITE) {
        postToRN({
          type: 'BASEMAP_STATUS',
          mode: CAMADA_SATELITE,
          status: 'unavailable',
          message: 'Satélite indisponível sem conexão; exibindo malha viária local.'
        });
      } else {
        postToRN({
          type: 'BASEMAP_STATUS',
          mode: CAMADA_PADRAO,
          status: 'ready',
          message: ''
        });
      }
    } else if (msg.type === 'SET_PICKING') {
      state.picking = !!msg.picking;
      atualizarClassePickingMapa(state.picking);
    } else if (msg.type === 'SET_ALT_ROUTES') {
      state.altRoutes = msg.altRoutes || [];
      draw();
    } else if (msg.type === 'SET_HIGHLIGHT_SEGMENTS') {
      state.highlightSegments = msg.segments || [];
      draw();
    } else if (msg.type === 'SET_UNOFFICIAL_STREETS') {
      state.unofficialStreets = msg.streets || [];
      draw();
    } else if (msg.type === 'SET_DRAFT_STREET') {
      state.draftStreetVertices = msg.vertices || [];
      state.draftStreetGeometry = msg.geometry || null;
      if (msg.fit && state.draftStreetGeometry) {
        fitGeometries([state.draftStreetGeometry]);
      }
      draw();
    } else if (msg.type === 'SET_OCCURRENCES') {
      state.occurrences = msg.occurrences || [];
      draw();
    } else if (msg.type === 'SET_OCC_FILTER') {
      state.occCategoryFilter = msg.categoria || null;
      draw();
    } else if (msg.type === 'SET_VISITS') {
      state.visits = msg.visits || [];
      draw();
    } else if (msg.type === 'SET_SHOW_OCCURRENCES') {
      state.showOccurrences = msg.show !== false;
      draw();
    } else if (msg.type === 'SET_GPS_TRAIL') {
      state.gpsTrailGeometry = msg.geometry || null;
      draw();
    } else if (msg.type === 'SET_ROUTE_OBS') {
      state.routeObservations = msg.observations || [];
      draw();
    }
  };

  resize();
  postToRN({ type: 'MAP_READY', engine: 'canvas-fallback' });
  }
  // CDN indisponível ou lento não pode impedir o mapa vetorial local.
  // CSS é carregado dinamicamente para não bloquear o início do Canvas.
  if (window.ol) { iniciarMapa(); return; }
  var iniciado = false;
  var script = document.createElement('script');
  var prazo = setTimeout(iniciar, 3000);
  function iniciar() {
    if (iniciado) return;
    iniciado = true; clearTimeout(prazo);
    script.onload = script.onerror = null;
    if (window.ol) {
      var css = document.createElement('link'); css.rel = 'stylesheet';
      css.href = 'https://cdn.jsdelivr.net/npm/ol@v10.2.1/ol.css';
      var styleEl = document.head && document.head.querySelector ? document.head.querySelector('style') : null;
      if (styleEl && document.head.insertBefore) document.head.insertBefore(css, styleEl);
      else document.head.appendChild(css);
    }
    iniciarMapa();
  }
  script.async = true;
  script.src = 'https://cdn.jsdelivr.net/npm/ol@v10.2.1/dist/ol.js';
  script.onload = iniciar; script.onerror = iniciar;
  document.head.appendChild(script);

})();
</script>
</body>
</html>`;
