/* ==========================================================================
   public/sw.js — Service Worker (esqueleto do aplicativo)
   --------------------------------------------------------------------------
   • guarda o "esqueleto" do aplicativo (HTML, CSS, JS) para abertura rápida;
   • NÃO guarda respostas de `/api/*`: a rede viária tem vários MB e muda
     com frequência;
   • NÃO baixa tiles de mapas de terceiros: os tiles do OpenStreetMap
     têm política de uso e o download massivo depende de autorização.

   Estratégia: **rede primeiro, cache como reserva** (network-first). Com
   rede, o usuário sempre recebe a versão atual do aplicativo; sem rede, o
   esqueleto salvo é usado.
   ========================================================================== */

const CACHE = 'siga-rotas-v23';

/** Arquivos do esqueleto do aplicativo. */
const ESQUELETO = [
  '/',
  '/index.html',
  '/styles.css',
  '/config.js',
  '/logo-siga-app.png',
  '/app.js',
  '/clienteRede.js',
  '/armazenamentoIndexedDB.js',
  '/campoWebService.js',
  '/camadaBase.js',
  '/zip.js',
  '/gpx.js',
  '/exportarGpxWeb.js',
  '/planejamentoCircuito.js',
  '/revisoesEndereco.js',
  '/resumoRota.js',
  '/navegacaoUI.js',
  '/ocorrenciasUI.js',
  '/planejamento/modeloVisitas.js',
  '/planejamento/xlsxCodec.js',
  '/planejamento/importadorExcel.js',
  '/planejamento/planejamentoVisitas.js',
  '/planejamento/vendor/fflate.mjs',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
  '/vendor/ol/ol.js',
  '/vendor/ol/ol.css',
  '/core/pontoTrajeto.js',
  '/core/coresTrechos.js',
  '/core/enderecoDigital.js',
  '/core/enderecoDigitalService.js',
  '/core/geo.js',
  '/core/config.js',
  '/core/spatialIndex.js',
  '/core/graph.js',
  '/core/router.js',
  '/core/ordemParadas.js',
  '/core/rotaParadas.js',
  '/core/wfs.js',
  '/core/fonteGPS.js',
  '/core/simulador.js',
  '/core/instrucoes.js',
  '/core/navegacao.js',
  '/ocorrencias/catalogo.js',
  '/ocorrencias/preferencias.js',
  '/ocorrencias/regras.js',
  '/ocorrencias/roteamentoAlternativo.js',
  '/campo/modeloCampo.js',
  '/campo/filtroGps.js',
  '/campo/repositorioCampo.js',
  '/campo/contratosBackend.js',
  '/campo/syncEngine.js',
  '/campo/loggerSistema.js',
  '/campo/ruasNaoOficiais.js',
  '/campo/pacoteLogs.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // `addAll` falha inteiro se um item não estiver disponível: cada item
      // é buscado individualmente para que a instalação nunca quebre.
      await Promise.all(
        ESQUELETO.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch(() => null),
        ),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const nomes = await caches.keys();
      await Promise.all(nomes.filter((n) => n !== CACHE).map((n) => caches.delete(n)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // recursos externos
  if (url.pathname.startsWith('/api/')) return; // a API nunca é cacheada
  if (url.pathname.endsWith('.ashx')) return; // proxy WebForms nunca é cacheado
  if (url.pathname === '/sw.js') return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        const resposta = await fetch(req);
        if (resposta && resposta.ok) {
          cache.put(req, resposta.clone()).catch(() => null);
        }
        return resposta;
      } catch (e) {
        const guardada = await cache.match(req);
        if (guardada) return guardada;
        if (req.mode === 'navigate') {
          const pagina = await cache.match('/index.html');
          if (pagina) return pagina;
        }
        throw e;
      }
    })(),
  );
});
