import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { CATEGORIAS_OCORRENCIA } from '../src/ocorrencias/catalogo.js';

const require = createRequire(new URL('../package.json', import.meta.url));
const babel = require('@babel/core');

function compilar(relPath, deps) {
  const source = readFileSync(new URL(relPath, import.meta.url), 'utf8');
  const code = babel.transformSync(source, {
    babelrc: false,
    configFile: false,
    plugins: [
      require.resolve('@babel/plugin-transform-react-jsx'),
      require.resolve('@babel/plugin-transform-modules-commonjs'),
    ],
  }).code;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', code)(
    (id) => {
      assert.ok(id in deps, `Dependência ausente em ${relPath}: ${id}`);
      return deps[id];
    },
    mod,
    mod.exports,
  );
  return mod.exports;
}

test('APK: OccurrenceCategoryIcon renderiza geometria vetorial proporcional sem emojis para todas as categorias', () => {
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
  };
  const rn = { View: 'View', StyleSheet: { create: (s) => s } };
  const mod = compilar('../src/components/OccurrenceCategoryIcon.js', {
    react: React,
    'react-native': rn,
  });

  for (const cat of CATEGORIAS_OCORRENCIA) {
    const tree = mod.OccurrenceCategoryIcon({ categoriaId: cat.id, size: 14, color: cat.cor });
    assert.equal(tree.type, 'View');
    assert.equal(tree.props.style[1].width, 14);
    assert.equal(tree.props.style[1].height, 14);
    assert.ok(Array.isArray(tree.props.children) && tree.props.children.length > 0);
  }
  const fallback = mod.OccurrenceCategoryIcon({ categoriaId: 'legado_desconhecido', size: 12 });
  assert.equal(fallback.type, 'View');
  assert.equal(fallback.props.style[1].width, 12);
});

test('APK: componentes e textos visíveis evitam jargão técnico e App envia logger ao painel de rede', () => {
  const visitSec = readFileSync(new URL('../src/components/VisitPlanningSection.js', import.meta.url), 'utf8');
  assert.match(visitSec, /padrão de 7 colunas/);
  assert.match(visitSec, /prioridade é calculada automaticamente/);

  const mapHtml = readFileSync(new URL('../src/map/mapHtml.js', import.meta.url), 'utf8');
  assert.match(mapHtml, /radius:\s*8\.5/);
  assert.match(mapHtml, /8\.5 \* dpr/);

  const netDiagRaw = readFileSync(new URL('../src/components/NetworkDiagnosticsPanel.js', import.meta.url), 'utf8');
  const netDiag = netDiagRaw.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(netDiag, /Construindo grafo|UTM 23S|Diagnóstico do grafo|ApiProxy\.ashx|WebForms|GeoServer/);

  const routeRes = readFileSync(new URL('../src/components/RouteResultPanel.js', import.meta.url), 'utf8');
  assert.doesNotMatch(routeRes, /Nós na rota|Acesso à rede|Via da rede/);
  assert.match(routeRes, /Pontos no caminho/);
  assert.match(routeRes, /Distância até a rua/);

  const appSrc = readFileSync(new URL('../App.js', import.meta.url), 'utf8');
  assert.match(appSrc, /criarPainelRede\(\{\s*service:\s*mobileNetworkService,\s*logger:\s*logSvc/);
});
