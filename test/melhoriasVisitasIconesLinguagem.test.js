import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  calcularPrioridadeAutomaticaVisita,
  contemTermoAtencaoCondicao,
} from '../planejamento/modeloVisitas.js';
import {
  parseXlsxBuffer,
  gerarModeloXlsxBuffer,
  exportarPlanilhaVisitasXlsx,
} from '../planejamento/xlsxCodec.js';
import {
  importarPlanilhaVisitas,
  confirmarImportacaoPlanilha,
} from '../planejamento/importadorExcel.js';
import {
  planejarVisitasPeriodo,
  atualizarStatusVisita,
  descreverDetalhesVisita,
} from '../planejamento/planejamentoVisitas.js';
import {
  CATEGORIAS_OCORRENCIA,
  CATEGORIAS_LEGADO,
  CLASSIFICACOES,
} from '../ocorrencias/catalogo.js';
import {
  svgIconeCategoria,
  svgIconeClassificacao,
  gerarHtmlOpcoesCategoriasEvitar,
} from '../public/ocorrenciasUI.js';
import { resumoRota } from '../public/resumoRota.js';
import { criarLoggerSistema } from '../campo/loggerSistema.js';

const CABECALHO_7_COLUNAS = [
  'id_paciente',
  'nome_paciente',
  'endereco_digital',
  'ultima_visita',
  'condicao',
  'ordem_planejamento',
  'visitado',
];

test('Frente 1: modelo e exportação Excel emitem estritamente as 7 colunas sem prioridade ou lat/lon', () => {
  const modeloBuf = gerarModeloXlsxBuffer();
  const lida = parseXlsxBuffer(modeloBuf);
  assert.equal(lida.ok, true);
  assert.deepEqual(lida.sheets[0].headers, CABECALHO_7_COLUNAS);

  const exportadoBytes = exportarPlanilhaVisitasXlsx(
    {
      pacientes: [
        {
          id: 'PAC-101',
          idPaciente: 'PAC-101',
          nome: 'Maria das Dores',
          enderecoDigital: '8FPG+22',
          latitude: -23.6639,
          longitude: -46.5333,
          ultimaVisitaEm: '2026-06-01',
          condicao: 'Gestante acompanhamento',
          prioridade: 'alta',
          ordemPlanejamento: 1,
          visitado: false,
          extras: { prioridade: 'alta', lat: '-23.6', lon: '-46.5', lng: '-46.5' },
        },
      ],
      visitas: [],
    },
    { apenasNaoVisitados: false },
  );
  const expLida = parseXlsxBuffer(exportadoBytes);
  assert.equal(expLida.ok, true);
  assert.deepEqual(expLida.sheets[0].headers, CABECALHO_7_COLUNAS);
  assert.equal(expLida.sheets[0].rows[0].values.id_paciente, 'PAC-101');
  assert.equal(expLida.sheets[0].rows[0].values.visitado, 'NÃO');
  assert.equal(expLida.sheets[0].headers.includes('prioridade'), false);
  assert.equal(expLida.sheets[0].headers.includes('latitude'), false);
  assert.equal(expLida.sheets[0].headers.includes('longitude'), false);
});

test('Frente 1: prioridade automática classifica gestante/acamado/atraso e recalcula após status', () => {
  const agora = '2026-11-16';
  assert.equal(contemTermoAtencaoCondicao('Gestante de risco'), true);
  assert.equal(
    calcularPrioridadeAutomaticaVisita(
      { condicao: 'Gestante', ultimaVisitaEm: '2026-11-10', visitado: true },
      { agora },
    ),
    'alta',
  );
  assert.equal(
    calcularPrioridadeAutomaticaVisita(
      { condicao: '', ultimaVisitaEm: '2026-06-01', visitado: false },
      { agora },
    ),
    'alta',
  );
  assert.equal(
    calcularPrioridadeAutomaticaVisita(
      { condicao: 'Acompanhamento de rotina', ultimaVisitaEm: '2026-11-10', visitado: true },
      { agora },
    ),
    'media',
  );
  assert.equal(
    calcularPrioridadeAutomaticaVisita(
      { condicao: '', ultimaVisitaEm: '2026-11-12', visitado: true },
      { agora },
    ),
    'baixa',
  );

  // Importação de planilha no novo formato de 7 colunas (sem coluna prioridade nem lat/lon)
  const planilha7ColBytes = exportarPlanilhaVisitasXlsx({
    pacientes: [
      {
        id: 'P1',
        idPaciente: 'P1',
        nome: 'Ana Gestante',
        enderecoDigital: '8FPG+22',
        ultimaVisitaEm: '2026-11-10',
        condicao: 'Gestante',
        ordemPlanejamento: 1,
        visitado: false,
      },
      {
        id: 'P2',
        idPaciente: 'P2',
        nome: 'Joao Rotina',
        enderecoDigital: '8FPG+23',
        ultimaVisitaEm: '2026-10-01',
        condicao: '',
        ordemPlanejamento: 2,
        visitado: false,
      },
    ],
    visitas: [],
  });
  const preview = importarPlanilhaVisitas(planilha7ColBytes, {
    agora,
    resolverEnderecoDigital: (codigo) => ({
      status: 'CONVERTIDO',
      latitude: -23.6639,
      longitude: -46.5333,
      codigoNormalizado: codigo,
    }),
  });
  assert.equal(preview.ok, true);
  assert.equal(preview.itensValidados.length, 2);
  assert.equal(preview.itensValidados.every((v) => v.prioridadeOrigem === 'automatica'), true);

  const confirmado = confirmarImportacaoPlanilha(preview, { agora });
  assert.equal(confirmado.ok, true);
  let plano = planejarVisitasPeriodo(confirmado.plano.pacientes, { agora });
  const gestante = plano.visitas.find((v) => v.idPaciente === 'P1');
  assert.equal(gestante.prioridadeCronograma, 'alta');
  const detalheAuto = descreverDetalhesVisita(gestante);
  assert.equal(detalheAuto.prioridadeTexto, 'Alta');
  assert.equal(detalheAuto.prioridadeOrigem, 'automatica');

  // Paciente sem condição clínica marcado como Realizada hoje -> prioridade automática cai para baixa
  plano = atualizarStatusVisita(plano, 'P2', 'realizada', { agora });
  const atualizada = plano.visitas.find((v) => v.idPaciente === 'P2');
  assert.equal(atualizada.prioridadeCronograma, 'baixa');
});

test('Frente 2: ícones Web/SVG sem emojis quebrados e com proporção adequada', () => {
  const emojisBanidos = /[\u{1FA9C}\u{1FAA8}\u2194\u{1F573}\u{1F6B6}\u{1F4CC}\u{1F43E}]/u;
  for (const cat of [...CATEGORIAS_OCORRENCIA, ...Object.values(CATEGORIAS_LEGADO)]) {
    assert.equal(emojisBanidos.test(cat.icone || ''), false, `Categoria ${cat.id} não deve usar emoji Unicode 13`);
    const svg = svgIconeCategoria(cat.id, { size: 14 });
    assert.match(svg, /^<svg[^>]*class="occ-svg-icon"[^>]*width="14" height="14"/);
  }
  for (const cls of Object.values(CLASSIFICACOES)) {
    const svgCls = svgIconeClassificacao(cls, { size: 14 });
    assert.match(svgCls, /^<svg[^>]*class="occ-svg-icon"[^>]*width="14" height="14"/);
  }
  const htmlPrefs = gerarHtmlOpcoesCategoriasEvitar([]);
  assert.match(htmlPrefs, /prefs-cat__icon/);
  assert.match(htmlPrefs, /<svg/);

  const css = readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.occ-cat-filter__icon/);
  assert.match(css, /\.occ-svg-icon/);
});

test('Frente 3 e 4: UI Web sem jargão técnico e logger com redação LGPD', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /Eixo viário oficial|Eixo não oficializado|prioridade, condição|Diagnóstico e logs/i);
  assert.match(html, /Registros para suporte/);
  assert.match(html, /Rua oficial/);
  assert.match(html, /Rua não oficializada/);

  const resumoTxt = resumoRota({
    modo: 'otimizada',
    otimizacao: { metodo: 'exato' },
    comparacao: { economia: 12, economiaPercentual: 8 },
  });
  assert.doesNotMatch(resumoTxt, /Held-Karp|2-opt|ótimo global|permutações/);

  const appJs = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(appJs, /'Construindo grafo'|'Carregando rede viária'|'Verificando o conteúdo da rede no WFS'|'Solicitando diagnóstico do grafo/);
  assert.match(appJs, /logger\.info\('mapa', 'rede_carregada'/);
  assert.match(appJs, /logger\.info\('mapa', 'diagnostico_rede'/);

  // Redação LGPD em logs do sistema (inclui campos das 7 colunas)
  const logger = criarLoggerSistema({ persistir: false });
  logger.info('excel', 'teste_lgpd', 'Importação teste', {
    id_paciente: 'PAC-999',
    nome_paciente: 'Joana Silva',
    condicao: 'Gestante',
    ultima_visita: '2026-09-01',
    totalRegistros: 12,
  });
  const evento = logger.listar().at(-1);
  assert.equal(evento.contexto.id_paciente, '[REDIGIDO]');
  assert.equal(evento.contexto.nome_paciente, '[REDIGIDO]');
  assert.equal(evento.contexto.condicao, '[REDIGIDO]');
  assert.equal(evento.contexto.ultima_visita, '[REDIGIDO]');
  assert.equal(evento.contexto.totalRegistros, 12);
});
