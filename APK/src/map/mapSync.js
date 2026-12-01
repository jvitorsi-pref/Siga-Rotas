/** Sincroniza dados/câmera sem recriar a WebView ao alternar estado do mapa/painel. */
const VAZIO = [];
export function criarSincronizacaoMapa(enviar) {
  let ultimo = {}, pronto = false, visivel = false, enquadrado = false, pendente = null, comandoPendente = null, origemComando = null;
  function comando(payload) {
    if (!pronto || !visivel) { comandoPendente = payload; origemComando = 'imperativo'; return; }
    comandoPendente = null; origemComando = null;
    pendente = null; enquadrado = true; enviar(payload);
  }
  function redimensionar() { if (pronto && visivel) enviar({ type: 'RESIZE_MAP' }); }
  function atualizar(p) {
    pronto = !!p.ready; visivel = p.visible !== false;
    if (!pronto) return;
    if (ultimo.session !== p.session) { ultimo = {}; enquadrado = false; pendente = null; }
    const features = p.features || VAZIO, geometry = p.routeGeometry || null;
    const modoBase = p.basemapMode === 'satelite' ? 'satelite' : 'osm';
    if (p.bottomInsetPx !== undefined && ultimo.bottomInsetPx !== p.bottomInsetPx) {
      enviar({ type: 'SET_VIEWPORT_INSETS', bottomInsetPx: Math.max(0, Math.round(Number(p.bottomInsetPx) || 0)) });
    }
    if (ultimo.basemapMode !== modoBase) enviar({ type: 'SET_BASEMAP', mode: modoBase });
    if (ultimo.features !== features) {
      enviar({ type: 'SET_NETWORK', features, fit: false });
      if (features.length && !enquadrado && pendente !== 'route') pendente = 'network';
    }
    if (ultimo.markers !== p.markers) enviar({ type: 'SET_MARKERS', markers: p.markers || VAZIO });
    if (ultimo.routeGeometry !== geometry || ultimo.routeSegments !== p.routeSegments || ultimo.suppressRouteFit !== p.suppressRouteFit) {
      enviar({ type: 'SET_ROUTE', geometry, segments: p.routeSegments || VAZIO, fit: false });
      if (geometry && ultimo.routeGeometry !== geometry && !p.suppressRouteFit) pendente = 'route';
      if ((!geometry || p.suppressRouteFit) && pendente === 'route') pendente = !enquadrado && features.length ? 'network' : null;
    }
    if (ultimo.position !== p.navigationPosition) enviar({ type: 'SET_POSITION', position: p.navigationPosition || null });
    if (p.occurrences !== undefined && ultimo.occurrences !== p.occurrences) {
      enviar({ type: 'SET_OCCURRENCES', occurrences: p.occurrences || VAZIO });
    }
    if (p.occCategoryFilter !== undefined && ultimo.occCategoryFilter !== p.occCategoryFilter) {
      enviar({ type: 'SET_OCC_FILTER', categoria: p.occCategoryFilter || null });
    }
    if (p.showOccurrences !== undefined && ultimo.showOccurrences !== p.showOccurrences) {
      enviar({ type: 'SET_SHOW_OCCURRENCES', show: p.showOccurrences !== false });
    }
    if (p.visitMarkers !== undefined && ultimo.visitMarkers !== p.visitMarkers) {
      enviar({ type: 'SET_VISITS', visits: p.visitMarkers || VAZIO });
    }
    if (p.altRoutes !== undefined && ultimo.altRoutes !== p.altRoutes) {
      enviar({ type: 'SET_ALT_ROUTES', altRoutes: p.altRoutes || VAZIO });
    }
    if (p.highlightSegments !== undefined && ultimo.highlightSegments !== p.highlightSegments) {
      enviar({ type: 'SET_HIGHLIGHT_SEGMENTS', segments: p.highlightSegments || VAZIO });
    }
    if (p.unofficialStreets !== undefined && ultimo.unofficialStreets !== p.unofficialStreets) {
      enviar({ type: 'SET_UNOFFICIAL_STREETS', streets: p.unofficialStreets || VAZIO });
    }
    if (
      (p.draftStreetVertices !== undefined && ultimo.draftStreetVertices !== p.draftStreetVertices) ||
      (p.draftStreetGeometry !== undefined && ultimo.draftStreetGeometry !== p.draftStreetGeometry)
    ) {
      enviar({
        type: 'SET_DRAFT_STREET',
        vertices: p.draftStreetVertices || VAZIO,
        geometry: p.draftStreetGeometry || null,
        fit: Boolean(p.draftStreetGeometry),
      });
    }
    if (p.gpsTrailGeometry !== undefined && ultimo.gpsTrailGeometry !== p.gpsTrailGeometry) {
      enviar({ type: 'SET_GPS_TRAIL', geometry: p.gpsTrailGeometry || null });
    }
    if (p.routeObservations !== undefined && ultimo.routeObservations !== p.routeObservations) {
      enviar({ type: 'SET_ROUTE_OBS', observations: p.routeObservations || VAZIO });
    }
    if (p.picking !== undefined && ultimo.picking !== !!p.picking) {
      enviar({ type: 'SET_PICKING', picking: !!p.picking });
    }
    if (p.centerRequest && p.centerRequest !== ultimo.centerRequest) {
      comandoPendente = { type: 'CENTER_POINT', lon: p.centerRequest.longitude, lat: p.centerRequest.latitude };
      origemComando = 'prop';
    } else if (!p.centerRequest && origemComando === 'prop') {
      comandoPendente = null; origemComando = null;
    }
    if (visivel && ultimo.visible !== true) redimensionar();
    if (visivel && comandoPendente) {
      const payload = comandoPendente; comandoPendente = null; comando(payload);
    } else if (visivel && pendente) {
      enviar({ type: pendente === 'route' ? 'FIT_ROUTE' : 'FIT_NETWORK' }); pendente = null; enquadrado = true;
    }
    ultimo = { ...p, features, routeGeometry: geometry, position: p.navigationPosition, visible: visivel, basemapMode: modoBase, picking: p.picking !== undefined ? !!p.picking : undefined };
  }
  return { atualizar, comando, redimensionar };
}
