import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { zipSync, strToU8 } from '../planejamento/vendor/fflate.js';

import {
  STATUS_VISITA,
  criarPeriodoPlanejamento,
  parseDataFlexivel,
} from '../planejamento/modeloVisitas.js';
import {
  exportarPlanilhaVisitasXlsx,
  gerarModeloXlsxBuffer,
  parseXlsxBuffer,
} from '../planejamento/xlsxCodec.js';
import {
  confirmarImportacaoPlanilha,
  prepararImportacaoPlanilha,
} from '../planejamento/importadorExcel.js';
import {
  adicionarPacienteAoPlanejamento,
  atualizarStatusVisita,
  converterVisitaParaPontoTrajeto,
  criarMotorPrioridadeVisitas,
  definirCapacidadePlanejamento,
  descreverDetalhesVisita,
  formatarDistanciaProximidade,
  formatarNomePessoa,
  obterVisitasPlanejadasOrdenadas,
  organizarCronogramaVisitas,
  pesquisarPacientesPlanejamento,
  precomputarProximidades,
  recomendarVisitasParaPlanejamento,
  recusarRecomendacao,
  removerPacienteDoPlanejamento,
  reordenarPacienteNoPlanejamento,
  restaurarRecomendacoesRecusadas,
  substituirPacienteNoPlanejamento,
  sugerirVisitasOportunisticas,
  sugerirVisitasProximasAoTrajeto,
} from '../planejamento/planejamentoVisitas.js';

import * as modeloApk from '../APK/src/planejamento/modeloVisitas.js';
import * as xlsxApk from '../APK/src/planejamento/xlsxCodec.js';
import * as impApk from '../APK/src/planejamento/importadorExcel.js';
import * as planApk from '../APK/src/planejamento/planejamentoVisitas.js';

import { buildGraph } from '../core/graph.js';
import { CodificarCurto, ResolverEnderecoDigital } from '../core/enderecoDigital.js';
import { createServer } from '../server/index.js';
import { criarDriverSqliteCore } from '../APK/src/services/armazenamentoSqliteCore.js';
import { loadRealFeatures } from './helpers.js';

function criarXlsxSimplesTeste(linhas, { sheetName = 'Visitas' } = {}) {
  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  const col = (i) => {
    let n = i + 1;
    let out = '';
    while (n > 0) {
      out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
      n = Math.floor((n - 1) / 26);
    }
    return out;
  };
  const shared = [];
  const sharedIdx = new Map();
  const intern = (txt) => {
    const k = String(txt);
    if (!sharedIdx.has(k)) {
      sharedIdx.set(k, shared.length);
      shared.push(k);
    }
    return sharedIdx.get(k);
  };

  const rowsXml = linhas
    .map((cells, r) => {
      const rNum = r + 1;
      const cs = cells
        .map((val, c) => {
          if (val === undefined || val === null || val === '') return '';
          const ref = `${col(c)}${rNum}`;
          if (typeof val === 'object' && val.excelDateSerial != null) {
            return `<c r="${ref}" s="1"><v>${val.excelDateSerial}</v></c>`;
          }
          if (typeof val === 'number') {
            return `<c r="${ref}"><v>${val}</v></c>`;
          }
          return `<c r="${ref}" t="s"><v>${intern(val)}</v></c>`;
        })
        .filter(Boolean)
        .join('');
      return `<row r="${rNum}">${cs}</row>`;
    })
    .join('');

  const sharedXml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${shared.length}" uniqueCount="${shared.length}">` +
    shared.map((s) => `<si><t>${esc(s)}</t></si>`).join('') +
    '</sst>';

  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/></cellXfs>' +
    '</styleSheet>';

  return zipSync({
    '[Content_Types].xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '</Types>',
    ),
    '_rels/.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>',
    ),
    'xl/workbook.xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        `<sheets><sheet name="${esc(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>' +
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        '</Relationships>',
    ),
    'xl/sharedStrings.xml': strToU8(sharedXml),
    'xl/styles.xml': strToU8(stylesXml),
    'xl/worksheets/sheet1.xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
        `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`,
    ),
  });
}

test('APK compartilha exatamente os módulos de planejamento da raiz', () => {
  assert.equal(modeloApk.STATUS_VISITA, STATUS_VISITA);
  assert.equal(xlsxApk.parseXlsxBuffer, parseXlsxBuffer);
  assert.equal(impApk.prepararImportacaoPlanilha, prepararImportacaoPlanilha);
  assert.equal(planApk.sugerirVisitasOportunisticas, sugerirVisitasOportunisticas);
});

test('xlsxCodec gera modelo válido sem dados reais de pacientes e lê sharedStrings + datas Excel', () => {
  const modeloBytes = gerarModeloXlsxBuffer();
  const parsedModelo = parseXlsxBuffer(modeloBytes);
  assert.equal(parsedModelo.ok, true);
  assert.equal(parsedModelo.sheets[0].name, 'Cronograma');
  assert.equal(parsedModelo.sheets[0].rows.length, 0);
  assert.ok(parsedModelo.sheets[0].headers.includes('endereco_digital'));

  // Rejeita arquivo corrompido ou formato legado .xls com erro claro
  const invalido = parseXlsxBuffer(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, ...new Array(40).fill(0)]));
  assert.equal(invalido.ok, false);
  assert.equal(invalido.reason, 'FORMATO_XLS_LEGADO');

  const corrompido = parseXlsxBuffer(new Uint8Array([1, 2, 3, 4]));
  assert.equal(corrompido.ok, false);

  // Leitura com sharedStrings + data serial Excel (46346 -> 2026-11-20)
  assert.equal(parseDataFlexivel(46346), '2026-11-20');
  assert.equal(parseDataFlexivel('25/11/2026'), '2026-11-25');
});

test('Importador .xlsx valida erros por linha, integra CEP Digital, deduplica e preserva visitas concluídas', () => {
  const plusA = CodificarCurto(-23.6639, -46.5318);
  const plusB = CodificarCurto(-23.6645, -46.5311);
  const plusC = CodificarCurto(-23.6652, -46.5303);

  const bytes = criarXlsxSimplesTeste([
    [
      'ID Paciente',
      'Nome Completo',
      'CEP Digital',
      'Latitude',
      'Longitude',
      'Data Prevista',
      'Última Visita',
      'Prioridade',
      'Planejada',
      'Observações',
    ],
    ['EXEMPLO-SUBSTITUIR', 'Paciente Exemplo', plusA, '', '', '2026-11-20', '', 'alta', 'SIM', ''],
    ['P-01', 'Cadastro Teste 01', plusA, '', '', { excelDateSerial: 46346 }, '01/10/2026', 'alta', 'SIM', 'Manhã'],
    ['P-01', 'Cadastro Teste 01', plusA, '', '', '2026-11-20', '', 'alta', 'SIM', 'Duplicado na planilha'],
    ['P-02', 'Cadastro Teste 02', '', -23.6645, -46.5311, '22/11/2026', '', 'media', 'NAO', 'Base territorial próxima'],
    ['P-03', 'Cadastro Inválido', 'CODIGO-RUIM', '', '', '22/11/2026', '', 'baixa', 'SIM', ''],
    ['P-04', 'Cadastro Teste 04', plusC, '', '', '15/12/2026', '2026-09-10', 'baixa', 'SIM', 'Fora da janela de 14 dias'],
  ]);

  const agora = Date.UTC(2026, 10, 16, 12, 0, 0);
  const preview = prepararImportacaoPlanilha({
    bytes,
    periodo: { tipo: 'dias', quantidadeDias: 14, dataInicio: '2026-11-16' },
    agora,
  });

  assert.equal(preview.ok, true);
  assert.equal(preview.resumo.validas, 3); // P-01, P-02, P-04 (EXEMPLO ignorado, P-01 dup mesclado, P-03 erro)
  assert.equal(preview.resumo.comErro, 1);
  assert.equal(preview.resumo.duplicadasNaPlanilha, 1);
  assert.equal(preview.resumo.visitasPlanejadas, 2);
  assert.equal(preview.resumo.baseTerritorial, 1);
  assert.match(preview.erros[0].mensagem, /P-03|Cadastro Inválido/);

  // P-02 veio por coordenadas e gerou Endereço Digital pelo algoritmo oficial
  const p2 = preview.itensValidados.find((i) => i.idPaciente === 'P-02');
  assert.ok(p2.enderecoDigital);
  assert.equal(ResolverEnderecoDigital(plusB).ok, true);

  const conf = confirmarImportacaoPlanilha(preview, { agora });
  assert.equal(conf.ok, true);
  assert.equal(conf.totalVisitas, 3);

  // Marca P-01 como realizada e reimporta a mesma planilha: P-01 não duplica e mantém status realizada
  const vis1 = conf.plano.visitas.find((v) => v.idPaciente === 'P-01');
  const planoAposVisita = atualizarStatusVisita(conf.plano, vis1.id, STATUS_VISITA.REALIZADA, { agora });
  const previewReimport = prepararImportacaoPlanilha({
    bytes,
    pacientesExistentes: planoAposVisita.pacientes,
    visitasExistentes: planoAposVisita.visitas,
    agora,
  });
  assert.equal(previewReimport.resumo.atualizacoesExistentes, 3);
  const reimport = confirmarImportacaoPlanilha(previewReimport, {
    planoExistente: planoAposVisita,
    agora,
  });
  assert.equal(reimport.totalVisitas, 3);
  assert.equal(
    reimport.plano.visitas.find((v) => v.idPaciente === 'P-01').status,
    STATUS_VISITA.REALIZADA,
  );
});

test('Planejamento Inteligente: período configurável, pre-batching, sugestões oportunísticas (nunca auto-inseridas) e gancho clínico futuro', () => {
  const features = loadRealFeatures();
  const realGraph = buildGraph(features);

  const bytes = criarXlsxSimplesTeste([
    ['id_paciente', 'nome_paciente', 'latitude', 'longitude', 'data_prevista', 'ultima_visita', 'prioridade', 'planejada'],
    ['PAC-1', 'Domicílio A', -23.6639, -46.5318, '2026-11-16', '2026-09-01', 'alta', 'SIM'],
    ['PAC-2', 'Domicílio B (próximo)', -23.6644, -46.5312, '2026-11-28', '2026-08-15', 'media', 'NAO'],
    ['PAC-3', 'Domicílio C (sem última visita)', -23.6648, -46.5308, '2026-11-18', '', 'baixa', 'NAO'],
    ['PAC-4', 'Domicílio D (distante)', -23.7050, -46.4950, '2026-12-20', '2026-10-20', 'media', 'SIM'],
  ]);

  const agora = Date.UTC(2026, 10, 16, 10, 0, 0);
  const periodo14 = criarPeriodoPlanejamento({ tipo: 'dias', quantidadeDias: 14, dataInicio: '2026-11-16' }, agora);
  const preview = prepararImportacaoPlanilha({ bytes, periodo: periodo14, agora });
  const { plano } = confirmarImportacaoPlanilha(preview, { agora });

  const org = organizarCronogramaVisitas(plano, { periodo: periodo14, agora });
  assert.equal(org.criteriosClinicosAtivos, false);
  assert.equal(org.planejadasNoPeriodo.length, 1); // PAC-1
  assert.equal(org.planejadasForaPeriodo.length, 1); // PAC-4 (2026-12-20)
  assert.equal(org.baseTerritorial.length, 2); // PAC-2 e PAC-3

  // Quando muda período para 45 dias, PAC-4 entra no período configurável
  const periodo45 = criarPeriodoPlanejamento({ tipo: 'dias', quantidadeDias: 45, dataInicio: '2026-11-16' }, agora);
  const org45 = organizarCronogramaVisitas(plano, { periodo: periodo45, agora });
  assert.equal(org45.planejadasNoPeriodo.length, 2);

  // Marca PAC-1 como NÃO REALIZADA (ausente) e verifica sugestões oportunísticas na malha real
  const vis1 = plano.visitas.find((v) => v.idPaciente === 'PAC-1');
  const planoAusente = atualizarStatusVisita(plano, vis1.id, STATUS_VISITA.NAO_REALIZADA, { agora });

  const preBatch = precomputarProximidades(plano, { raioMetros: 400, graph: realGraph, agora });
  assert.ok(Array.isArray(preBatch[vis1.id]));

  const rotaOriginal = [converterVisitaParaPontoTrajeto(vis1, 'B')];
  const sugestoes = sugerirVisitasOportunisticas(planoAusente, {
    visitaNaoRealizada: vis1,
    rotaAtiva: rotaOriginal,
    raioMetros: 500,
    graph: realGraph,
    agora,
  });

  // PAC-2 e PAC-3 são sugeridos, PAC-4 (longe) não entra, e rotaOriginal NÃO foi mutada!
  assert.equal(rotaOriginal.length, 1);
  assert.ok(sugestoes.some((s) => s.visita.idPaciente === 'PAC-2'));
  assert.ok(sugestoes.some((s) => s.visita.idPaciente === 'PAC-3'));
  assert.equal(sugestoes.some((s) => s.visita.idPaciente === 'PAC-4'), false);

  const sugSemData = sugestoes.find((s) => s.visita.idPaciente === 'PAC-3');
  assert.ok(sugSemData.lacunasDados.some((m) => /última visita não informada/i.test(m)));

  // Gancho de extensão clínica futura funciona sem inventar pesos por padrão
  const motorDefault = createMotor();
  assert.equal(motorDefault.criteriosClinicosAtivos, false);
  const motorComPlugin = criarMotorPrioridadeVisitas({
    avaliadorClinico: {
      id: 'plugin_teste',
      rotulo: 'Regra oficial simulada em teste',
      avaliar: (v) =>
        v.idPaciente === 'PAC-3'
          ? { ajustePontuacao: 50, etiquetas: ['Prioridade plugin'], motivo: 'Etiqueta externa' }
          : { ajustePontuacao: 0 },
    },
  });
  assert.equal(motorComPlugin.criteriosClinicosAtivos, true);
  const avalPlugin = motorComPlugin.avaliar(sugSemData.visita, { agora });
  assert.ok(avalPlugin.etiquetasClinicas.includes('Prioridade plugin'));
});

function createMotor() {
  return criarMotorPrioridadeVisitas();
}

test('SQLite real persiste plano de visitas + pacientes e servidor serve /planejamento/*.js', async (t) => {
  const driver = criarDriverSqliteCore({
    sqlite: {
      async openDatabaseAsync(filename) {
        const db = new DatabaseSync(filename);
        const api = {
          execAsync: async (sql) => db.exec(sql),
          runAsync: async (sql, params = []) => {
            const info = db.prepare(sql).run(...params);
            return { changes: Number(info?.changes ?? 0) };
          },
          getFirstAsync: async (sql, params = []) => db.prepare(sql).get(...params) ?? null,
          getAllAsync: async (sql, params = []) => db.prepare(sql).all(...params),
          withExclusiveTransactionAsync: async (fn) => {
            db.exec('BEGIN IMMEDIATE');
            try {
              const r = await fn(api);
              db.exec('COMMIT');
              return r;
            } catch (e) {
              db.exec('ROLLBACK');
              throw e;
            }
          },
          closeAsync: async () => db.close(),
        };
        return api;
      },
    },
    nomeBanco: ':memory:',
  });
  await driver.init();

  const bytes = criarXlsxSimplesTeste([
    ['id_paciente', 'nome_paciente', 'endereco_digital'],
    ['SQL-1', 'Paciente SQLite', CodificarCurto(-23.6639, -46.5318)],
  ]);
  const preview = prepararImportacaoPlanilha({ bytes });
  const { plano } = confirmarImportacaoPlanilha(preview);
  await driver.savePlanoVisitas(plano);
  const lido = await driver.getPlanoVisitas();
  assert.equal(lido.visitas.length, 1);
  assert.equal(lido.pacientes[0].nome, 'Paciente SQLite');
  await driver.clearPlanoVisitas();
  assert.equal(await driver.getPlanoVisitas(), null);
  await driver.close();

  const srv = createServer({
    service: {
      options: { autoUpdate: { enabled: false }, layerName: 'teste' },
      update: {},
      status: () => ({ ready: true, source: 'snapshot' }),
      ensureReady: async () => ({ graph: { diagnostics: {} }, features: [], diagnostics: {} }),
    },
  });
  t.after(() => new Promise((r) => srv.close(r)));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  for (const mod of ['modeloVisitas.js', 'xlsxCodec.js', 'importadorExcel.js', 'planejamentoVisitas.js', 'vendor/fflate.js']) {
    const resp = await fetch(`http://127.0.0.1:${port}/planejamento/${mod}`);
    assert.equal(resp.status, 200, `/planejamento/${mod} deve estar acessível`);
  }
});

test('Esquema evoluído (ordem_planejamento, visitado, condicao), validação de inconsistências e planejamento manual sem sobrescrita', () => {
  const plus1 = CodificarCurto(-23.6639, -46.5318);
  const plus2 = CodificarCurto(-23.6641, -46.5315);
  const plus3 = CodificarCurto(-23.6643, -46.5312);
  const plus4 = CodificarCurto(-23.6646, -46.5309);
  const plus5 = CodificarCurto(-23.6648, -46.5306);

  const bytes = criarXlsxSimplesTeste([
    ['id_paciente', 'nome_paciente', 'endereco_digital', 'prioridade', 'ultima_visita', 'condicao', 'ordem_planejamento', 'visitado', 'microarea_extra'],
    ['E-1', 'Paciente Ordem 2', plus1, 'baixa', '2026-10-01', 'Rotina', '2', 'NÃO', 'EQ-A'],
    ['E-2', 'Paciente Ordem 1', plus2, 'media', '', 'Acamado', '1', 'NÃO', 'EQ-A'],
    ['E-3', 'Paciente Ordem Invalida', plus3, 'alta', '2026-09-01', 'Gestante alto risco', 'abc', 'NÃO', 'EQ-B'],
    ['E-4', 'Paciente Visitado SIM', plus4, 'alta', '2026-11-10', 'Puerpério', '', 'SIM', 'EQ-B'],
    ['E-5', 'Paciente Disponivel Proximo', plus5, 'baixa', '2026-11-12', '', '', 'NÃO', 'EQ-A'],
  ]);

  const agora = Date.UTC(2026, 10, 16, 12, 0, 0);
  const preview = prepararImportacaoPlanilha({ bytes, agora });
  assert.equal(preview.ok, true);
  assert.equal(preview.resumo.validas, 5);
  assert.equal(preview.resumo.visitasPlanejadas, 2);
  assert.equal(preview.resumo.visitadosNaPlanilha, 1);
  assert.ok(preview.inconsistencias.some((i) => i.tipo === 'ordem_invalida'));
  assert.deepEqual(preview.colunasExtras, ['microarea_extra']);

  const { plano } = confirmarImportacaoPlanilha(preview, { agora });
  const planejados = obterVisitasPlanejadasOrdenadas(plano);
  // Ordem manual do ACS (1 depois 2) é respeitada estritamente mesmo que ordem 2 tenha prioridade diferente
  assert.deepEqual(planejados.map((v) => v.idPaciente), ['E-2', 'E-1']);

  // Recomendações nunca incluem E-4 (visitado=SIM) nem E-1/E-2 (já planejados); E-3 (alta + gestante) vence E-5 (baixa) mesmo perto
  const rec = recomendarVisitasParaPlanejamento(plano, { agora });
  assert.equal(rec.recomendacoes.some((r) => r.idPaciente === 'E-4'), false);
  assert.equal(rec.recomendacoes.some((r) => r.idPaciente === 'E-1' || r.idPaciente === 'E-2'), false);
  assert.equal(rec.recomendacoes[0].idPaciente, 'E-3');
  assert.equal(rec.recomendacoes[0].proximidadeCalculavel, true);
  assert.match(rec.recomendacoes[0].motivoResumo, /Prioridade alta/i);

  // Paciente sem data de última visita sinaliza histórico ausente (nunca inventa data)
  const e2 = plano.visitas.find((v) => v.idPaciente === 'E-2');
  assert.equal(e2.ultimaVisitaEm, null);

  // CRUD manual do planejamento: capacidade, mover, substituir, remover, recusar e restaurar
  let editado = definirCapacidadePlanejamento(plano, 4, agora);
  assert.equal(editado.capacidadeVisitas, 4);
  editado = adicionarPacienteAoPlanejamento(editado, 'E-3', { agora });
  assert.deepEqual(obterVisitasPlanejadasOrdenadas(editado).map((v) => v.idPaciente), ['E-2', 'E-1', 'E-3']);
  editado = reordenarPacienteNoPlanejamento(editado, 'E-3', 'up', { agora });
  assert.deepEqual(obterVisitasPlanejadasOrdenadas(editado).map((v) => v.idPaciente), ['E-2', 'E-3', 'E-1']);
  editado = substituirPacienteNoPlanejamento(editado, 'E-1', 'E-5', { agora });
  assert.deepEqual(obterVisitasPlanejadasOrdenadas(editado).map((v) => v.idPaciente), ['E-2', 'E-3', 'E-5']);
  assert.equal(editado.visitas.find((v) => v.idPaciente === 'E-1').ordemPlanejamento, null);
  editado = removerPacienteDoPlanejamento(editado, 'E-5', { agora });
  assert.deepEqual(obterVisitasPlanejadasOrdenadas(editado).map((v) => v.idPaciente), ['E-2', 'E-3']);

  editado = recusarRecomendacao(editado, 'E-5', { agora });
  assert.equal(
    recomendarVisitasParaPlanejamento(editado, { agora }).recomendacoes.some((r) => r.idPaciente === 'E-5'),
    false,
  );
  editado = restaurarRecomendacoesRecusadas(editado, { agora });
  assert.equal(
    recomendarVisitasParaPlanejamento(editado, { agora }).recomendacoes.some((r) => r.idPaciente === 'E-5'),
    true,
  );
});

test('Cenário realista com 700 pacientes, 5 planejados, visitas concluídas/pendentes, exportação e reimportação sem perdas', () => {
  const agora = Date.UTC(2026, 10, 16, 14, 0, 0);
  const cabecalho = [
    'id_paciente',
    'nome_paciente',
    'endereco_digital',
    'prioridade',
    'ultima_visita',
    'condicao',
    'ordem_planejamento',
    'visitado',
    'equipe_ref',
  ];
  const linhas = [cabecalho];
  const condicoes = [
    'Acamado / curativo',
    'Gestante alto risco',
    'Hipertensão / acompanhamento',
    'Puerpério / recém-nascido',
    '',
  ];
  const prioridades = ['alta', 'media', 'baixa'];
  // 700 pacientes distribuídos pela região de Santo André
  for (let i = 1; i <= 700; i++) {
    const lat = -23.655 - ((i % 35) * 0.0011);
    const lon = -46.545 + (Math.floor(i / 35) * 0.0014);
    const plus = CodificarCurto(lat, lon);
    const idPac = `PAC-${String(i).padStart(4, '0')}`;
    const nome = `Paciente Territorial ${String(i).padStart(3, '0')}`;
    const prio = i <= 5 ? (i === 5 ? 'baixa' : 'media') : (i === 12 ? 'alta' : prioridades[i % 3]);
    const cond = i === 12 ? 'Acamado urgente / alta hospitalar' : condicoes[i % condicoes.length];
    const ultimaVisita =
      i === 12
        ? new Date(agora - 210 * 86400000).toISOString().slice(0, 10)
        : i % 7 === 0
          ? ''
          : new Date(agora - ((i * 5) % 150 + 3) * 86400000).toISOString().slice(0, 10);
    // Primeiros 5 pacientes possuem ordem manual (5 -> 1 invertida propositalmente para testar respeito à ordem)
    const ordem = i <= 5 ? String(6 - i) : '';
    linhas.push([idPac, nome, plus, prio, ultimaVisita, cond, ordem, 'NÃO', `EQ-${(i % 4) + 1}`]);
  }

  const xlsxBytes = criarXlsxSimplesTeste(linhas, { sheetName: 'Cronograma' });
  const t0 = performance.now();
  const preview = prepararImportacaoPlanilha({ bytes: xlsxBytes, agora });
  assert.equal(preview.ok, true);
  assert.equal(preview.resumo.validas, 700);
  assert.equal(preview.resumo.visitasPlanejadas, 5);
  assert.equal(preview.resumo.baseTerritorial, 695);

  const { plano: planoInicial } = confirmarImportacaoPlanilha(preview, {
    capacidadeVisitas: 8,
    agora,
  });
  assert.equal(planoInicial.pacientes.length, 700);
  assert.equal(planoInicial.visitas.length, 700);

  // Ordem manual 1..5 corresponde a PAC-0005, PAC-0004, PAC-0003, PAC-0002, PAC-0001
  const planejadasIniciais = obterVisitasPlanejadasOrdenadas(planoInicial);
  assert.deepEqual(
    planejadasIniciais.map((v) => v.idPaciente),
    ['PAC-0005', 'PAC-0004', 'PAC-0003', 'PAC-0002', 'PAC-0001'],
  );

  // Motor de recomendação deve ranquear 695 elegíveis rapidamente, dando precedência a urgências/alta + condições + tempo + proximidade
  const recInfo = recomendarVisitasParaPlanejamento(planoInicial, { limite: 10, agora });
  assert.equal(recInfo.totalElegiveis, 695);
  assert.equal(recInfo.recomendacoes.length, 10);
  assert.equal(recInfo.vagasRestantes, 3); // capacidade 8 - 5 planejados
  // Todos os recomendados de topo têm prioridade alta (1000+ pts) vencendo baixa mesmo perto
  assert.equal(recInfo.recomendacoes[0].prioridade, 'alta');
  assert.ok(recInfo.recomendacoes[0].proximidadeCalculavel);
  assert.ok(recInfo.recomendacoes.some((r) => r.idPaciente === 'PAC-0012'));
  // Busca textual na base de 700 pacientes encontra paciente específico instantaneamente
  const busca = pesquisarPacientesPlanejamento(planoInicial, 'PAC-0350', { agora });
  assert.equal(busca.length, 1);
  assert.equal(busca[0].idPaciente, 'PAC-0350');
  const elapsedMs = performance.now() - t0;
  assert.ok(elapsedMs < 3000, `Fluxo de 700 pacientes deve ser rápido (levou ${elapsedMs.toFixed(1)} ms)`);

  // Incluir planejadas na rota NÃO marca nenhuma como visitado=SIM nem altera ultima_visita
  const pontosRota = planejadasIniciais.map((v, idx) => converterVisitaParaPontoTrajeto(v, `P${idx + 1}`));
  assert.equal(pontosRota.length, 5);
  assert.equal(planoInicial.visitas.some((v) => v.visitado === true), false);

  // Marca 2 planejados (PAC-0005 e PAC-0003) + 1 avulso fora do plano (PAC-0050) como REALIZADA;
  // e marca PAC-0004 como NAO_REALIZADA (permanece pendente sem alterar ultima_visita)
  const ultimaAntesPac4 = planoInicial.visitas.find((v) => v.idPaciente === 'PAC-0004').ultimaVisitaEm;
  let planoCampo = atualizarStatusVisita(planoInicial, 'PAC-0005', STATUS_VISITA.REALIZADA, { agora });
  planoCampo = atualizarStatusVisita(planoCampo, 'PAC-0003', STATUS_VISITA.REALIZADA, { agora });
  planoCampo = atualizarStatusVisita(planoCampo, 'PAC-0050', STATUS_VISITA.REALIZADA, { agora });
  planoCampo = atualizarStatusVisita(planoCampo, 'PAC-0004', STATUS_VISITA.NAO_REALIZADA, { agora });

  const pac5 = planoCampo.visitas.find((v) => v.idPaciente === 'PAC-0005');
  const pac50 = planoCampo.visitas.find((v) => v.idPaciente === 'PAC-0050');
  const pac4 = planoCampo.visitas.find((v) => v.idPaciente === 'PAC-0004');
  assert.equal(pac5.visitado, true);
  assert.equal(pac5.ultimaVisitaEm, '2026-11-16');
  assert.equal(pac50.visitado, true);
  assert.equal(pac50.ultimaVisitaEm, '2026-11-16');
  assert.equal(pac4.visitado, false);
  assert.equal(pac4.status, STATUS_VISITA.NAO_REALIZADA);
  assert.equal(pac4.ultimaVisitaEm, ultimaAntesPac4);

  // Visitados neste ciclo nunca voltam nas recomendações nem nas sugestões de rota
  const recApos = recomendarVisitasParaPlanejamento(planoCampo, { limite: 700, agora });
  assert.equal(recApos.recomendacoes.some((r) => r.idPaciente === 'PAC-0005' || r.idPaciente === 'PAC-0050'), false);
  const sugRota = sugerirVisitasProximasAoTrajeto({
    pacientes: planoCampo.pacientes,
    visitasPlanejadas: planoCampo.visitas,
    pontoAncora: { latitude: pac50.latitude, longitude: pac50.longitude },
    raioMetros: 800,
    limite: 20,
    agora,
  });
  assert.equal(sugRota.some((s) => s.pacienteId === pac50.pacienteId), false);

  // Exportação principal (completa = 700) e secundária (somente não visitados = 697)
  const expCompletaBytes = exportarPlanilhaVisitasXlsx(planoCampo, { apenasNaoVisitados: false, agora });
  const parsedCompleta = parseXlsxBuffer(expCompletaBytes);
  assert.equal(parsedCompleta.ok, true);
  assert.equal(parsedCompleta.sheets[0].rows.length, 700);
  const rowPac5 = parsedCompleta.sheets[0].rows.find((r) => r.values.id_paciente === 'PAC-0005').values;
  const rowPac50 = parsedCompleta.sheets[0].rows.find((r) => r.values.id_paciente === 'PAC-0050').values;
  const rowPac4 = parsedCompleta.sheets[0].rows.find((r) => r.values.id_paciente === 'PAC-0004').values;
  assert.equal(rowPac5.visitado, 'SIM');
  assert.equal(rowPac5.ultima_visita, '16/11/2026');
  assert.equal(rowPac50.visitado, 'SIM');
  assert.equal(rowPac4.visitado, 'NÃO');
  assert.equal(rowPac4.ordem_planejamento, 2); // ordem pendente preservada!
  assert.ok(rowPac4.equipe_ref); // coluna extra preservada!

  const expPendentesBytes = exportarPlanilhaVisitasXlsx(planoCampo, { apenasNaoVisitados: true, agora });
  const parsedPendentes = parseXlsxBuffer(expPendentesBytes);
  assert.equal(parsedPendentes.ok, true);
  // Mantém todos os 700 pacientes com coluna visitado ('SIM'/'NÃO') intacta, ordenando não visitados primeiro!
  assert.equal(parsedPendentes.sheets[0].rows.length, 700);
  const naoVisitadosExport = parsedPendentes.sheets[0].rows.slice(0, 697);
  const visitadosExport = parsedPendentes.sheets[0].rows.slice(697);
  assert.equal(naoVisitadosExport.every((r) => r.values.visitado === 'NÃO'), true);
  assert.equal(visitadosExport.length, 3);
  assert.equal(visitadosExport.every((r) => r.values.visitado === 'SIM'), true);

  // Reimportar planilha completa preservando plano existente e em novo ciclo sem duplicar nem perder dados
  const previewReimport = prepararImportacaoPlanilha({
    bytes: expCompletaBytes,
    pacientesExistentes: planoCampo.pacientes,
    visitasExistentes: planoCampo.visitas,
    agora,
  });
  assert.equal(previewReimport.resumo.validas, 700);
  assert.equal(previewReimport.resumo.visitadosNaPlanilha, 3);
  const { plano: planoReimportado } = confirmarImportacaoPlanilha(previewReimport, {
    planoExistente: planoCampo,
    agora,
  });
  assert.equal(planoReimportado.pacientes.length, 700);
  assert.equal(planoReimportado.visitas.length, 700);
  assert.equal(planoReimportado.visitas.find((v) => v.idPaciente === 'PAC-0005').visitado, true);
  assert.equal(planoReimportado.visitas.find((v) => v.idPaciente === 'PAC-0050').visitado, true);
  assert.deepEqual(
    obterVisitasPlanejadasOrdenadas(planoReimportado).map((v) => v.idPaciente),
    ['PAC-0004', 'PAC-0002', 'PAC-0001'],
  );
  // ACS consegue reorganizar livremente após reimportação
  const reorganizado = reordenarPacienteNoPlanejamento(planoReimportado, 'PAC-0001', 'up', { agora });
  assert.deepEqual(
    obterVisitasPlanejadasOrdenadas(reorganizado).map((v) => v.idPaciente),
    ['PAC-0004', 'PAC-0001', 'PAC-0002'],
  );
});

test('Refinamentos do planejamento: modal do mapa, regras Realizada/Não realizada, recomendações limpas e ordem sem duplicatas', () => {
  const agora = Date.UTC(2026, 10, 30, 12, 0, 0); // 30/11/2026 -> 184 dias após 30/05/2026
  const bytes = criarXlsxSimplesTeste([
    ['id_paciente', 'nome', 'endereco_digital', 'latitude', 'longitude', 'prioridade', 'condicao', 'ultima_visita', 'ordem_planejamento', 'visitado'],
    ['1', 'BENEDITO AGRIPINO', '588M7GP4+Q9', -23.6600, -46.5300, 'media', '', '2026-06-01', 1, 'NAO'],
    ['2', 'CARLOS ALMEIDA', '588M7GP4+R1', -23.6602, -46.5302, 'media', '', '2026-06-01', 2, 'NAO'],
    ['3', 'ANA PAULA DA SILVA', '588M7GP4+Q8', -23.6605, -46.5304, 'media', '', '2026-05-30', '', 'NAO'],
    ['4', 'MARIA DE SOUZA', '', -23.6720, -46.5350, 'alta', 'Acamado', '2026-09-20', '', 'NAO'],
    ['5', 'JOSE FERREIRA', '', -23.6850, -46.5450, 'baixa', '', '2026-05-30', '', 'NAO'],
    ['6', 'PEDRO VISITADO', '588M7GP4+ZZ', -23.6610, -46.5310, 'media', '', '2026-10-15', '', 'SIM'],
    ['7', 'SEM COORD', '', '', '', 'alta', '', '2026-05-30', '', 'NAO'],
  ]);

  const { plano } = confirmarImportacaoPlanilha(prepararImportacaoPlanilha({ bytes, agora }), { agora });

  // Cenário 3: Paciente inicialmente visitado (SIM) marcado como NAO_REALIZADA preserva ultima_visita anterior
  const aposNaoRealizada = atualizarStatusVisita(plano, '6', STATUS_VISITA.NAO_REALIZADA, { agora });
  const pedro = aposNaoRealizada.visitas.find((v) => v.idPaciente === '6');
  assert.equal(pedro.visitado, false);
  assert.equal(pedro.status, STATUS_VISITA.NAO_REALIZADA);
  assert.equal(pedro.ultimaVisitaEm, '2026-10-15');

  // Cenário 1 & 2: Detalhes do modal do mapa e registro Realizada atualiza visitado + ultima_visita e remove das recomendações
  const detalheAna = descreverDetalhesVisita(plano.visitas.find((v) => v.idPaciente === '3'), { agora });
  assert.equal(detalheAna.nome, 'Ana Paula da Silva');
  assert.equal(detalheAna.idPacienteTexto, '3');
  assert.equal(detalheAna.enderecoDigitalTexto, '588M7GP4+Q8');
  assert.equal(detalheAna.prioridadeTexto, 'Média');
  assert.equal(detalheAna.ultimaVisitaTexto, '30/05/2026 (há 184 dias)');
  assert.equal(detalheAna.situacaoPlanejamentoTexto, 'Fora do planejamento (base territorial)');
  assert.equal(detalheAna.statusVisitaTexto, 'Pendente (visitado: NÃO)');

  const planoComNula = {
    ...plano,
    visitas: [
      ...plano.visitas,
      {
        id: 'vis-sem-coord',
        pacienteId: 'pac-sem-coord',
        idPaciente: '7',
        nome: 'SEM COORD',
        enderecoDigital: '',
        latitude: null,
        longitude: '',
        prioridadeCronograma: 'alta',
        condicao: '',
        ultimaVisitaEm: '2026-05-30',
        ordemPlanejamento: null,
        planejada: false,
        visitado: false,
        status: STATUS_VISITA.PLANEJADA,
      },
    ],
  };

  // Cenário 5 & 6: Recomendações com formatação limpa, sem "próximo a N planejado(s)" nem motivo repetitivo
  const recInfo = recomendarVisitasParaPlanejamento(planoComNula, { limite: 10, agora });
  const recAna = recInfo.recomendacoes.find((r) => r.idPaciente === '3');
  const recMaria = recInfo.recomendacoes.find((r) => r.idPaciente === '4');
  const recJose = recInfo.recomendacoes.find((r) => r.idPaciente === '5');
  assert.ok(recAna && recMaria && recJose);
  assert.equal(recInfo.recomendacoes.some((r) => r.idPaciente === '6'), false); // visitado=SIM não recomendado
  assert.equal(recInfo.recomendacoes.some((r) => r.idPaciente === '7'), false); // sem coordenada válida (null/'' nunca vira 0)
  assert.equal(recMaria.motivoResumo, 'Paciente com prioridade alta e condição que exige atenção.');
  assert.equal(recJose.motivoResumo, 'Paciente há 184 dias sem receber visita.');
  assert.match(recAna.rotuloProximidade, /^\d+ m de Benedito Agripino$/);
  assert.equal(recAna.motivoResumo, 'Paciente com prioridade média, há 184 dias sem visita e próximo de Benedito Agripino.');
  assert.match(recMaria.rotuloProximidade, /^1,\d km de Carlos Almeida$/);
  assert.match(recJose.rotuloProximidade, /^\d+,\d km de Carlos Almeida$/);
  assert.doesNotMatch(recAna.rotuloProximidade, /planejado\(s\)/i);

  // Sem pacientes planejados: nunca inventa distância usando pontoReferencia
  const semPlano = removerPacienteDoPlanejamento(removerPacienteDoPlanejamento(plano, '1', { agora }), '2', { agora });
  assert.equal(semPlano.pacientes.length, 6); // remover nunca apaga da base territorial
  const recSemRef = recomendarVisitasParaPlanejamento(semPlano, {
    limite: 5,
    pontoReferencia: { latitude: -23.66, longitude: -46.53, rotulo: 'Origem' },
    agora,
  });
  assert.equal(recSemRef.recomendacoes[0].proximidadeCalculavel, false);
  assert.equal(recSemRef.recomendacoes[0].distanciaPlanejadoMetros, null);
  assert.equal(recSemRef.recomendacoes[0].rotuloProximidade, 'Nenhum paciente planejado como referência');

  // Cenário 7 & 8: Remover renumera 1..N e Substituir assume a posição exata sem duplicatas
  const removidoPrimeiro = removerPacienteDoPlanejamento(plano, '1', { agora });
  assert.deepEqual(
    obterVisitasPlanejadasOrdenadas(removidoPrimeiro).map((v) => ({ id: v.idPaciente, ord: v.ordemPlanejamento })),
    [{ id: '2', ord: 1 }],
  );
  assert.ok(removidoPrimeiro.pacientes.find((p) => p.idPaciente === '1'));

  const substituido = substituirPacienteNoPlanejamento(plano, '1', '3', { agora });
  assert.deepEqual(
    obterVisitasPlanejadasOrdenadas(substituido).map((v) => ({ id: v.idPaciente, ord: v.ordemPlanejamento })),
    [{ id: '3', ord: 1 }, { id: '2', ord: 2 }],
  );
  // Tentativa de substituir por alguém já planejado ou já visitado não cria duplicata
  const dupTentativa = substituirPacienteNoPlanejamento(substituido, '2', '3', { agora });
  assert.deepEqual(
    obterVisitasPlanejadasOrdenadas(dupTentativa).map((v) => v.idPaciente),
    ['3', '2'],
  );

  // Cenário 4: Aplicar à rota (converterVisitaParaPontoTrajeto) não altera status de visitado nem ultima_visita
  const parada = converterVisitaParaPontoTrajeto(plano.visitas.find((v) => v.idPaciente === '1'));
  assert.ok(parada);
  assert.equal(plano.visitas.find((v) => v.idPaciente === '1').visitado, false);

  // Marcar recomendada como realizada remove-a das recomendações imediatas
  const planoComAnaRealizada = atualizarStatusVisita(plano, '3', STATUS_VISITA.REALIZADA, { agora });
  const recAposAnaRealizada = recomendarVisitasParaPlanejamento(planoComAnaRealizada, { limite: 10, agora });
  assert.equal(recAposAnaRealizada.recomendacoes.some((r) => r.idPaciente === '3'), false);
  assert.equal(planoComAnaRealizada.visitas.find((v) => v.idPaciente === '3').ultimaVisitaEm, '2026-11-30');

  // Helpers auxiliares
  assert.equal(formatarNomePessoa('JOAO DA SILVA'), 'Joao da Silva');
  assert.equal(formatarNomePessoa('Benedito Agripino'), 'Benedito Agripino');
  assert.equal(formatarDistanciaProximidade(84.4), '84 m');
  assert.equal(formatarDistanciaProximidade(1420), '1,4 km');
});

test('Interface Web e APK mantêm modal do mapa e 4 ações exclusivas na aba Planejamento', () => {
  const indexHtml = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const appJs = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const swJs = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');

  assert.match(indexHtml, /id="visit-detail-modal"/);
  assert.match(indexHtml, /id="visit-detail-realizada"/);
  assert.match(indexHtml, /id="visit-detail-nao-realizada"/);
  assert.match(appJs, /abrirModalDetalheVisitaWeb/);
  assert.match(appJs, /descreverDetalhesVisita/);
  assert.match(appJs, /data-visit-move="up"[\s\S]*data-visit-move="down"[\s\S]*data-visit-replace-start="1"[\s\S]*data-visit-plan-remove="1"/);
  assert.match(swJs, /siga-rotas-v25/);
  assert.doesNotMatch(swJs, /fflate\.mjs/);
});

