import React, { useState } from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import {
  PERIODOS_PLANEJAMENTO,
  ROTULOS_PERIODO,
  STATUS_VISITA,
  STATUS_VISITA_META,
  calcularTempoTranscorrido,
  formatarDataPtBr,
} from '../planejamento/modeloVisitas.js';
import {
  formatarNomePessoa,
  obterVisitasPlanejadasOrdenadas,
  pesquisarPacientesPlanejamento,
  recomendarVisitasParaPlanejamento,
} from '../planejamento/planejamentoVisitas.js';
import { COLORS } from '../theme/colors';

const PERIODOS_UI = [
  PERIODOS_PLANEJAMENTO.LIVRE,
  PERIODOS_PLANEJAMENTO.DIARIO,
  PERIODOS_PLANEJAMENTO.SEMANAL,
  PERIODOS_PLANEJAMENTO.MENSAL,
];

const FILTROS_STATUS = [
  { id: 'planejadas', rotulo: 'Planejamento' },
  { id: 'recomendacoes', rotulo: 'Recomendações' },
  { id: 'realizadas', rotulo: 'Visitados' },
  { id: 'nao_realizadas', rotulo: 'Não realizadas' },
  { id: 'todos', rotulo: 'Todos' },
];

function rotuloPrioridade(p) {
  if (p === 'alta') return 'Alta';
  if (p === 'baixa') return 'Baixa';
  return 'Média';
}

export function VisitPlanningSection({
  pacientes = [],
  plano = null,
  periodo = PERIODOS_PLANEJAMENTO.LIVRE,
  capacidadeVisitas = null,
  sugestoesProximas = [],
  recomendacoesInfo = null,
  feedback = null,
  onChangePeriodo,
  onChangeCapacidade,
  onPickImport,
  onDownloadTemplate,
  onExportFull,
  onExportPending,
  onGeneratePlan,
  onApplyToRoute,
  onAddVisitToRoute,
  onAddPatientToPlan,
  onRemovePatientFromPlan,
  onReorderPatient,
  onReplacePatient,
  onAcceptRecommendation,
  onDismissRecommendation,
  onRestoreDismissed,
  onUpdateVisitStatus,
  onFocusVisit,
  onClearVisits,
}) {
  const [expanded, setExpanded] = useState(false);
  const [filtroStatus, setFiltroStatus] = useState('planejadas');
  const [buscaTexto, setBuscaTexto] = useState('');
  const [substituindoId, setSubstituindoId] = useState(null);
  const [buscaSubstituicao, setBuscaSubstituicao] = useState('');
  const [capacidadeTexto, setCapacidadeTexto] = useState(
    capacidadeVisitas != null ? String(capacidadeVisitas) : '',
  );

  const visitasPlano = Array.isArray(plano?.visitas) ? plano.visitas : [];
  const planejadasPendentes = obterVisitasPlanejadasOrdenadas(plano, { incluirVisitadas: false });
  const totalPlanejadas = planejadasPendentes.length;
  const totalRealizadas = visitasPlano.filter(
    (v) => v.visitado === true || v.status === STATUS_VISITA.REALIZADA,
  ).length;
  const capEfetiva = capacidadeVisitas ?? plano?.capacidadeVisitas ?? null;

  const recRes = recomendacoesInfo || recomendarVisitasParaPlanejamento(plano, { limite: 12 });
  const recomendacoes = Array.isArray(recRes?.recomendacoes) ? recRes.recomendacoes : [];
  const recusadosCount = Array.isArray(plano?.recusadosIds) ? plano.recusadosIds.length : 0;

  const buscaResultados = buscaTexto.trim()
    ? pesquisarPacientesPlanejamento(plano, buscaTexto.trim(), { limite: 15 })
    : [];

  const visitaSubstituindo = substituindoId
    ? planejadasPendentes.find((v) => v.id === substituindoId) || null
    : null;
  const disponiveisSubstituicao = visitaSubstituindo
    ? pesquisarPacientesPlanejamento(plano, buscaSubstituicao.trim(), {
        filtro: 'disponiveis',
        limite: 18,
      })
    : [];

  const itensFiltroGeral = (() => {
    if (filtroStatus === 'realizadas') {
      return visitasPlano.filter((v) => v.visitado === true || v.status === STATUS_VISITA.REALIZADA);
    }
    if (filtroStatus === 'nao_realizadas') {
      return visitasPlano.filter((v) => v.status === STATUS_VISITA.NAO_REALIZADA && !v.visitado);
    }
    if (filtroStatus === 'todos') {
      return visitasPlano.slice(0, 40);
    }
    return [];
  })();

  const handleCapacityApply = (raw) => {
    setCapacidadeTexto(raw);
    const cleaned = String(raw || '').replace(/\D+/g, '');
    if (!cleaned) {
      onChangeCapacidade?.(null);
      return;
    }
    const n = Number(cleaned);
    if (Number.isFinite(n) && n >= 1) {
      onChangeCapacidade?.(Math.min(1000, Math.round(n)));
    }
  };

  return (
    <View style={styles.container}>
      <TouchableOpacity
        style={styles.header}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((v) => !v)}
      >
        <View style={styles.headerRow}>
          <Text style={styles.title}>
            {expanded ? '▾' : '▸'} Planejamento de visitas ({pacientes.length})
          </Text>
          <View style={styles.summaryPill}>
            <Text style={styles.summaryPillText}>
              {totalPlanejadas} plano · {totalRealizadas}/{visitasPlano.length || 0} visitadas
            </Text>
          </View>
        </View>
      </TouchableOpacity>

      {!!feedback?.message && (
        <View
          style={[
            styles.feedbackBox,
            feedback.status === 'error' ? styles.feedbackErr : styles.feedbackOk,
          ]}
        >
          <Text
            style={[
              styles.feedbackText,
              { color: feedback.status === 'error' ? '#991b1b' : '#065f46' },
            ]}
          >
            {feedback.message}
          </Text>
        </View>
      )}

      {expanded && (
        <View style={styles.body}>
          <View style={styles.configRow}>
            <View style={styles.capBox}>
              <Text style={styles.capLabel}>Capacidade (visitas):</Text>
              <TextInput
                style={styles.capInput}
                value={capacidadeTexto}
                onChangeText={handleCapacityApply}
                placeholder="Livre"
                placeholderTextColor={COLORS.muted}
                keyboardType="numeric"
                maxLength={4}
              />
              {capEfetiva != null && (
                <Text style={styles.capMeta}>
                  {totalPlanejadas}/{capEfetiva} vagas
                </Text>
              )}
            </View>
          </View>

          <View style={styles.periodRow} accessibilityRole="radiogroup" aria-label="Janela opcional de planejamento">
            {PERIODOS_UI.map((perId) => {
              const ativo = periodo === perId;
              return (
                <TouchableOpacity
                  key={perId}
                  style={[styles.periodBtn, ativo && styles.periodBtnActive]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: ativo }}
                  onPress={() => onChangePeriodo?.(perId)}
                >
                  <Text style={[styles.periodBtnText, ativo && styles.periodBtnTextActive]}>
                    {ROTULOS_PERIODO[perId] || perId}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={styles.actionsGrid}>
            <TouchableOpacity style={styles.actionBtnPrimary} onPress={onPickImport}>
              <Text style={styles.actionBtnPrimaryText}>Importar planilha (.xlsx)</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.actionBtnGhost} onPress={onDownloadTemplate}>
              <Text style={styles.actionBtnGhostText}>Modelo (.xlsx)</Text>
            </TouchableOpacity>
          </View>

          {pacientes.length > 0 && (
            <>
              <View style={styles.actionsGrid}>
                {onExportFull && (
                  <TouchableOpacity style={styles.actionBtnSecondary} onPress={onExportFull}>
                    <Text style={styles.actionBtnSecondaryText}>Exportar completa (.xlsx)</Text>
                  </TouchableOpacity>
                )}
                {onExportPending && (
                  <TouchableOpacity style={styles.actionBtnGhost} onPress={onExportPending}>
                    <Text style={styles.actionBtnGhostText}>Exportar não visitados</Text>
                  </TouchableOpacity>
                )}
              </View>

              <View style={styles.actionsGrid}>
                {onGeneratePlan && (
                  <TouchableOpacity style={styles.actionBtnGhost} onPress={onGeneratePlan}>
                    <Text style={styles.actionBtnGhostText}>Atualizar recomendações</Text>
                  </TouchableOpacity>
                )}
                {totalPlanejadas > 0 && (
                  <TouchableOpacity style={styles.actionBtnPrimary} onPress={onApplyToRoute}>
                    <Text style={styles.actionBtnPrimaryText}>
                      Aplicar à rota ({totalPlanejadas})
                    </Text>
                  </TouchableOpacity>
                )}
              </View>

              <View style={styles.searchBox}>
                <TextInput
                  style={styles.searchInput}
                  value={buscaTexto}
                  onChangeText={setBuscaTexto}
                  placeholder="Buscar paciente por nome, ID, Plus Code ou condição..."
                  placeholderTextColor={COLORS.muted}
                />
                {!!buscaTexto && (
                  <TouchableOpacity style={styles.searchClear} onPress={() => setBuscaTexto('')}>
                    <Text style={styles.searchClearText}>✕</Text>
                  </TouchableOpacity>
                )}
              </View>

              {buscaResultados.length > 0 && (
                <View style={styles.searchResultsBox}>
                  <Text style={styles.sectionSubTitle}>
                    Resultados da busca ({buscaResultados.length}{buscaResultados.length === 15 ? '+' : ''})
                  </Text>
                  {buscaResultados.map((item) => {
                    const elegivelSubst =
                      visitaSubstituindo &&
                      !item.visitado &&
                      item.ordemPlanejamento == null &&
                      !item.planejado &&
                      item.id !== visitaSubstituindo.id;
                    return (
                      <View key={`busca-${item.id}`} style={styles.searchRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.visitName} numberOfLines={1}>
                            {formatarNomePessoa(item.nome) || item.nome} {item.idPaciente ? `(${item.idPaciente})` : ''}
                          </Text>
                          <Text style={styles.visitMeta}>
                            {item.enderecoDigital || 'Sem Plus Code'} · {item.prioridadeLabel} · {item.rotuloTempo}
                            {item.visitado ? ' · Visitado (SIM)' : item.ordemPlanejamento != null ? ` · Plano #${item.ordemPlanejamento}` : ''}
                          </Text>
                          {!!item.condicao && (
                            <Text style={styles.visitReasons}>Condição: {item.condicao}</Text>
                          )}
                        </View>
                        <View style={styles.searchRowBtns}>
                          {elegivelSubst ? (
                            <TouchableOpacity
                              style={styles.includeBtn}
                              onPress={() => {
                                onReplacePatient?.(visitaSubstituindo.id, item.id);
                                setSubstituindoId(null);
                                setBuscaSubstituicao('');
                                setBuscaTexto('');
                              }}
                            >
                              <Text style={styles.includeBtnText}>⇄ Substituir #{visitaSubstituindo.ordemPlanejamento}</Text>
                            </TouchableOpacity>
                          ) : !item.visitado && item.ordemPlanejamento == null && !item.planejado ? (
                            <TouchableOpacity
                              style={styles.miniOkBtn}
                              onPress={() => onAddPatientToPlan?.(item.id)}
                            >
                              <Text style={styles.miniOkText}>+ Planejar</Text>
                            </TouchableOpacity>
                          ) : null}
                          <TouchableOpacity
                            style={styles.miniNeutralBtn}
                            onPress={() => onAddVisitToRoute?.(item)}
                          >
                            <Text style={styles.miniNeutralText}>+ Rota</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    );
                  })}
                </View>
              )}
            </>
          )}

          {visitaSubstituindo && (
            <View style={styles.replaceBanner}>
              <View style={styles.replaceBannerHead}>
                <Text style={[styles.replaceBannerText, { flex: 1 }]}>
                  Substituindo vaga #{visitaSubstituindo.ordemPlanejamento}:{' '}
                  {formatarNomePessoa(visitaSubstituindo.nome) || visitaSubstituindo.nome}
                </Text>
                <TouchableOpacity
                  onPress={() => {
                    setSubstituindoId(null);
                    setBuscaSubstituicao('');
                  }}
                >
                  <Text style={styles.replaceCancelText}>Cancelar</Text>
                </TouchableOpacity>
              </View>
              <TextInput
                style={styles.replaceSearchInput}
                value={buscaSubstituicao}
                onChangeText={setBuscaSubstituicao}
                placeholder="Filtrar paciente disponível da base territorial..."
                placeholderTextColor={COLORS.muted}
              />
              {disponiveisSubstituicao.length === 0 ? (
                <Text style={styles.emptyHint}>
                  Nenhum paciente disponível na base territorial para este filtro.
                </Text>
              ) : (
                <View style={styles.replaceList}>
                  {disponiveisSubstituicao.map((item) => (
                    <View key={`sub-${item.id}`} style={styles.replaceItem}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.visitName} numberOfLines={1}>
                          {formatarNomePessoa(item.nome) || item.nome}
                          {item.idPaciente ? ` (ID ${item.idPaciente})` : ''}
                        </Text>
                        <Text style={styles.visitMeta}>
                          {item.enderecoDigital || 'Sem Plus Code'} · {item.prioridadeLabel}
                        </Text>
                      </View>
                      <TouchableOpacity
                        style={styles.includeBtn}
                        onPress={() => {
                          onReplacePatient?.(visitaSubstituindo.id, item.id);
                          setSubstituindoId(null);
                          setBuscaSubstituicao('');
                        }}
                      >
                        <Text style={styles.includeBtnText}>Selecionar</Text>
                      </TouchableOpacity>
                    </View>
                  ))}
                </View>
              )}
            </View>
          )}

          {sugestoesProximas.length > 0 && (
            <View style={styles.suggestionBanner}>
              <Text style={styles.suggestionTitle}>
                Sugestão oportunística próxima ao trajeto ({sugestoesProximas.length})
              </Text>
              <Text style={styles.suggestionHint}>
                Pacientes não visitados próximos à rota (não marca visita realizada automaticamente):
              </Text>
              {sugestoesProximas.map((sug) => (
                <View key={sug.id} style={styles.suggestionCard}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.suggestionName}>{sug.nome}</Text>
                    <Text style={styles.suggestionMeta}>
                      {Math.round(sug.distanciaTrajetoMetros || 0)} m do trajeto · {sug.motivoResumo || `Prioridade ${Math.round(sug.pontuacaoPrioridade || 0)}`}
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={styles.includeBtn}
                    onPress={() => onAddVisitToRoute?.(sug)}
                  >
                    <Text style={styles.includeBtnText}>+ Rota</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )}

          {pacientes.length > 0 && (
            <View style={styles.filterRow}>
              {FILTROS_STATUS.map((f) => {
                const ativo = filtroStatus === f.id;
                const badgeCount =
                  f.id === 'planejadas'
                    ? totalPlanejadas
                    : f.id === 'recomendacoes'
                      ? recomendacoes.length
                      : f.id === 'realizadas'
                        ? totalRealizadas
                        : null;
                return (
                  <TouchableOpacity
                    key={f.id}
                    style={[styles.filterChip, ativo && styles.filterChipActive]}
                    onPress={() => setFiltroStatus(f.id)}
                  >
                    <Text style={[styles.filterChipText, ativo && styles.filterChipTextActive]}>
                      {f.rotulo}{badgeCount != null ? ` (${badgeCount})` : ''}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          {filtroStatus === 'planejadas' && visitasPlano.length > 0 && (
            <View style={styles.visitList}>
              {planejadasPendentes.length === 0 ? (
                <Text style={styles.emptyHint}>
                  Nenhuma visita pendente com ordem de planejamento. Aceite recomendações ou busque pacientes para montar sua ordem livremente.
                </Text>
              ) : (
                planejadasPendentes.map((visita, idx) => {
                  const tempo = calcularTempoTranscorrido(visita.ultimaVisitaEm);
                  const ultimaTxt = tempo.ultimaVisitaIso
                    ? `${formatarDataPtBr(tempo.ultimaVisitaIso)} (${tempo.rotuloTempo})`
                    : 'Histórico ausente';
                  const meta = STATUS_VISITA_META[visita.status] || STATUS_VISITA_META[STATUS_VISITA.PLANEJADA];
                  return (
                    <View key={visita.id} style={styles.visitCard}>
                      <TouchableOpacity
                        style={styles.visitHeader}
                        onPress={() => onFocusVisit?.(visita)}
                      >
                        <Text style={styles.visitName} numberOfLines={1}>
                          #{visita.ordemPlanejamento ?? idx + 1} · {formatarNomePessoa(visita.nome) || visita.nome}
                        </Text>
                        <View style={[styles.statusBadge, { backgroundColor: meta.fundo, borderColor: meta.cor }]}>
                          <Text style={[styles.statusBadgeText, { color: meta.cor }]}>
                            {rotuloPrioridade(visita.prioridadeCronograma)}
                          </Text>
                        </View>
                      </TouchableOpacity>
                      <Text style={styles.visitMeta}>
                        {visita.idPaciente ? `ID ${visita.idPaciente} · ` : ''}
                        {visita.enderecoDigital || `${Number(visita.latitude).toFixed(5)}, ${Number(visita.longitude).toFixed(5)}`} · Última: {ultimaTxt}
                      </Text>
                      {!!visita.condicao && (
                        <Text style={styles.visitReasons}>Condição: {visita.condicao}</Text>
                      )}
                      <View style={styles.visitActions}>
                        <TouchableOpacity
                          style={[styles.miniNeutralBtn, idx === 0 && styles.btnDisabled]}
                          disabled={idx === 0}
                          accessibilityLabel="Mover para cima"
                          onPress={() => onReorderPatient?.(visita.id, 'up')}
                        >
                          <Text style={styles.miniNeutralText}>↑</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.miniNeutralBtn, idx === planejadasPendentes.length - 1 && styles.btnDisabled]}
                          disabled={idx === planejadasPendentes.length - 1}
                          accessibilityLabel="Mover para baixo"
                          onPress={() => onReorderPatient?.(visita.id, 'down')}
                        >
                          <Text style={styles.miniNeutralText}>↓</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.miniNeutralBtn}
                          onPress={() => {
                            setSubstituindoId(visita.id);
                            setBuscaSubstituicao('');
                          }}
                        >
                          <Text style={styles.miniNeutralText}>Substituir</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.miniWarnBtn}
                          onPress={() => onRemovePatientFromPlan?.(visita.id)}
                        >
                          <Text style={styles.miniWarnText}>Remover</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })
              )}
            </View>
          )}

          {(filtroStatus === 'recomendacoes' || (filtroStatus === 'planejadas' && recomendacoes.length > 0)) && (
            <View style={styles.recommendBox}>
              <View style={styles.recommendHeader}>
                <Text style={styles.sectionSubTitle}>
                  Recomendações de apoio ({recomendacoes.length} de {recRes?.totalElegiveis || recomendacoes.length})
                </Text>
                {recusadosCount > 0 && onRestoreDismissed && (
                  <TouchableOpacity onPress={onRestoreDismissed}>
                    <Text style={styles.restoreLink}>Restaurar recusadas ({recusadosCount})</Text>
                  </TouchableOpacity>
                )}
              </View>
              {recomendacoes.length === 0 ? (
                <Text style={styles.emptyHint}>
                  Sem novas recomendações elegíveis (pacientes já planejados, visitados neste ciclo ou recusados não são re-recomendados).
                </Text>
              ) : (
                recomendacoes.slice(0, filtroStatus === 'recomendacoes' ? 12 : 4).map((rec) => (
                  <View key={`rec-${rec.id}`} style={styles.recommendCard}>
                    <TouchableOpacity
                      style={styles.visitHeader}
                      onPress={() => onFocusVisit?.(rec)}
                    >
                      <Text style={styles.visitName} numberOfLines={1}>
                        {formatarNomePessoa(rec.nome) || rec.nome}
                      </Text>
                      <View style={[styles.statusBadge, rec.prioridade === 'alta' ? styles.prioAltaBadge : styles.prioNormBadge]}>
                        <Text style={[styles.statusBadgeText, rec.prioridade === 'alta' ? styles.prioAltaText : styles.prioNormText]}>
                          {rec.prioridadeLabel}
                        </Text>
                      </View>
                    </TouchableOpacity>
                    <Text style={styles.visitMeta}>
                      {rec.identificacaoResumo || rec.enderecoDigital || 'Sem Plus Code'}
                    </Text>
                    <View style={styles.recommendInfoBox}>
                      <Text style={styles.recommendField}>Prioridade: {rec.prioridadeLabel}.</Text>
                      {!!rec.condicao && (
                        <Text style={styles.recommendField}>Condição: {rec.condicao}.</Text>
                      )}
                      <Text style={styles.recommendField}>Última visita: {rec.ultimaVisitaResumo}.</Text>
                      <Text style={styles.recommendField}>Proximidade: {rec.rotuloProximidade}.</Text>
                    </View>
                    <View style={styles.recommendReasonBox}>
                      <Text style={styles.recommendReasonText}>Motivo: {rec.motivoResumo}</Text>
                    </View>
                    <View style={styles.visitActions}>
                      {visitaSubstituindo ? (
                        <TouchableOpacity
                          style={styles.includeBtn}
                          onPress={() => {
                            onReplacePatient?.(visitaSubstituindo.id, rec.id);
                            setSubstituindoId(null);
                            setBuscaSubstituicao('');
                            setFiltroStatus('planejadas');
                          }}
                        >
                          <Text style={styles.includeBtnText}>⇄ Substituir #{visitaSubstituindo.ordemPlanejamento}</Text>
                        </TouchableOpacity>
                      ) : (
                        <TouchableOpacity
                          style={styles.miniOkBtn}
                          onPress={() => onAcceptRecommendation?.(rec.id)}
                        >
                          <Text style={styles.miniOkText}>✓ Aceitar no plano</Text>
                        </TouchableOpacity>
                      )}
                      <TouchableOpacity
                        style={styles.miniWarnBtn}
                        onPress={() => onDismissRecommendation?.(rec.id)}
                      >
                        <Text style={styles.miniWarnText}>✕ Recusar</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.miniNeutralBtn}
                        onPress={() => onAddVisitToRoute?.(rec)}
                      >
                        <Text style={styles.miniNeutralText}>+ Rota</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))
              )}
            </View>
          )}

          {filtroStatus !== 'planejadas' && filtroStatus !== 'recomendacoes' && itensFiltroGeral.length > 0 && (
            <View style={styles.visitList}>
              {itensFiltroGeral.map((visita) => {
                const meta = STATUS_VISITA_META[visita.status] || STATUS_VISITA_META[STATUS_VISITA.PLANEJADA];
                const tempo = calcularTempoTranscorrido(visita.ultimaVisitaEm);
                return (
                  <View key={visita.id} style={styles.visitCard}>
                    <TouchableOpacity
                      style={styles.visitHeader}
                      onPress={() => onFocusVisit?.(visita)}
                    >
                      <Text style={styles.visitName} numberOfLines={1}>
                        {visita.ordemPlanejamento != null ? `#${visita.ordemPlanejamento} · ` : ''}
                        {visita.nome}
                      </Text>
                      <View style={[styles.statusBadge, { backgroundColor: meta.fundo, borderColor: meta.cor }]}>
                        <Text style={[styles.statusBadgeText, { color: meta.cor }]}>
                          {visita.visitado ? 'Visitado (SIM)' : meta.rotulo}
                        </Text>
                      </View>
                    </TouchableOpacity>
                    <Text style={styles.visitMeta}>
                      {rotuloPrioridade(visita.prioridadeCronograma)} · {visita.enderecoDigital || `${Number(visita.latitude).toFixed(5)}, ${Number(visita.longitude).toFixed(5)}`} · Última: {tempo.ultimaVisitaIso ? formatarDataPtBr(tempo.ultimaVisitaIso) : 'Ausente'}
                    </Text>
                    {!!visita.condicao && (
                      <Text style={styles.visitReasons}>Condição: {visita.condicao}</Text>
                    )}
                    <View style={styles.visitActions}>
                      {visita.status !== STATUS_VISITA.REALIZADA && (
                        <TouchableOpacity
                          style={styles.miniOkBtn}
                          onPress={() => onUpdateVisitStatus?.(visita.id, STATUS_VISITA.REALIZADA)}
                        >
                          <Text style={styles.miniOkText}>✓ Realizada</Text>
                        </TouchableOpacity>
                      )}
                      {visita.status !== STATUS_VISITA.NAO_REALIZADA && (
                        <TouchableOpacity
                          style={styles.miniWarnBtn}
                          onPress={() => onUpdateVisitStatus?.(visita.id, STATUS_VISITA.NAO_REALIZADA)}
                        >
                          <Text style={styles.miniWarnText}>✕ Não realizada</Text>
                        </TouchableOpacity>
                      )}
                      {visita.visitado && (
                        <TouchableOpacity
                          style={styles.miniNeutralBtn}
                          onPress={() => onUpdateVisitStatus?.(visita.id, STATUS_VISITA.PLANEJADA)}
                        >
                          <Text style={styles.miniNeutralText}>Reabrir</Text>
                        </TouchableOpacity>
                      )}
                      {!visita.visitado && visita.ordemPlanejamento == null && (
                        <TouchableOpacity
                          style={styles.miniOkBtn}
                          onPress={() => onAddPatientToPlan?.(visita.id)}
                        >
                          <Text style={styles.miniOkText}>+ Planejar</Text>
                        </TouchableOpacity>
                      )}
                      <TouchableOpacity
                        style={styles.miniNeutralBtn}
                        onPress={() => onAddVisitToRoute?.(visita)}
                      >
                        <Text style={styles.miniNeutralText}>+ Rota</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })}
            </View>
          )}

          {pacientes.length === 0 ? (
            <Text style={styles.emptyHint}>
              Importe uma planilha Excel (.xlsx) no padrão de 7 colunas (id_paciente, nome_paciente, endereco_digital, ultima_visita, condicao, ordem_planejamento e visitado). A prioridade é calculada automaticamente.
            </Text>
          ) : (
            <TouchableOpacity style={styles.clearBtn} onPress={onClearVisits}>
              <Text style={styles.clearBtnText}>Limpar planejamento local</Text>
            </TouchableOpacity>
          )}

          <Text style={styles.clinicalNote}>
            Recomendações apoiam a decisão do ACS com prioridade automática baseada na condição cadastrada, tempo sem visita e proximidade geográfica, sem diagnósticos automáticos; a ordem final é sempre definida pelo ACS.
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginHorizontal: 14,
    marginTop: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 10,
    backgroundColor: COLORS.panel,
    overflow: 'hidden',
  },
  header: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: COLORS.panel2,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  title: {
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.text,
  },
  summaryPill: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
    backgroundColor: 'rgba(15, 118, 110, 0.12)',
  },
  summaryPillText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#0f766e',
  },
  feedbackBox: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  feedbackOk: { backgroundColor: '#ecfdf5' },
  feedbackErr: { backgroundColor: '#fef2f2' },
  feedbackText: { fontSize: 11.5, fontWeight: '600' },
  body: {
    padding: 12,
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  configRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  capBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.panel2,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  capLabel: { fontSize: 11.5, fontWeight: '600', color: COLORS.text },
  capInput: {
    minWidth: 54,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.text,
    backgroundColor: COLORS.white,
    textAlign: 'center',
  },
  capMeta: { fontSize: 11, color: '#0f766e', fontWeight: '700', marginLeft: 'auto' },
  periodRow: {
    flexDirection: 'row',
    gap: 6,
  },
  periodBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 7,
    paddingVertical: 6,
    alignItems: 'center',
    backgroundColor: COLORS.panel2,
  },
  periodBtnActive: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  periodBtnText: { fontSize: 11.5, fontWeight: '600', color: COLORS.text },
  periodBtnTextActive: { color: COLORS.white, fontWeight: '700' },
  actionsGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  actionBtnPrimary: {
    flex: 1,
    backgroundColor: COLORS.accent,
    borderRadius: 7,
    paddingVertical: 8,
    paddingHorizontal: 10,
    alignItems: 'center',
  },
  actionBtnPrimaryText: { color: COLORS.white, fontSize: 11.5, fontWeight: '700' },
  actionBtnSecondary: {
    flex: 1,
    backgroundColor: '#0f766e',
    borderRadius: 7,
    paddingVertical: 8,
    paddingHorizontal: 10,
    alignItems: 'center',
  },
  actionBtnSecondaryText: { color: COLORS.white, fontSize: 11.5, fontWeight: '700' },
  actionBtnGhost: {
    flex: 1,
    borderWidth: 1,
    borderColor: COLORS.accent,
    borderRadius: 7,
    paddingVertical: 8,
    paddingHorizontal: 10,
    alignItems: 'center',
    backgroundColor: COLORS.panel,
  },
  actionBtnGhostText: { color: COLORS.accent, fontSize: 11.5, fontWeight: '700' },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 8,
    backgroundColor: COLORS.white,
    paddingHorizontal: 10,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 7,
    fontSize: 12,
    color: COLORS.text,
  },
  searchClear: { padding: 4 },
  searchClearText: { fontSize: 12, color: COLORS.muted, fontWeight: '700' },
  searchResultsBox: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 8,
    gap: 6,
    backgroundColor: COLORS.panel2,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  searchRowBtns: { flexDirection: 'row', gap: 4 },
  replaceBanner: {
    borderWidth: 1,
    borderColor: '#f59e0b',
    backgroundColor: '#fffbeb',
    borderRadius: 8,
    padding: 8,
    gap: 6,
  },
  replaceBannerHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  replaceBannerText: { fontSize: 11.5, color: '#92400e', fontWeight: '600' },
  replaceCancelText: { fontSize: 11, color: '#b45309', fontWeight: '700' },
  replaceSearchInput: {
    borderWidth: 1,
    borderColor: '#fcd34d',
    borderRadius: 6,
    backgroundColor: COLORS.white,
    paddingHorizontal: 8,
    paddingVertical: 5,
    fontSize: 11.5,
    color: COLORS.text,
  },
  replaceList: {
    borderWidth: 1,
    borderColor: '#fde68a',
    borderRadius: 6,
    backgroundColor: COLORS.white,
    paddingHorizontal: 6,
  },
  replaceItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 5,
    borderBottomWidth: 1,
    borderBottomColor: '#f3f4f6',
  },
  recommendInfoBox: {
    gap: 2,
  },
  recommendField: {
    fontSize: 11,
    color: COLORS.text,
    lineHeight: 15,
  },
  recommendReasonBox: {
    backgroundColor: '#f0fdfa',
    borderWidth: 1,
    borderColor: '#ccfbf1',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  recommendReasonText: {
    fontSize: 11,
    color: '#0f766e',
    lineHeight: 15,
  },
  suggestionBanner: {
    borderWidth: 1,
    borderColor: '#c4b5fd',
    backgroundColor: '#f5f3ff',
    borderRadius: 8,
    padding: 9,
    gap: 6,
  },
  suggestionTitle: { fontSize: 12, fontWeight: '700', color: '#5b21b6' },
  suggestionHint: { fontSize: 11, color: '#6d28d9' },
  suggestionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: '#ddd6fe',
    borderRadius: 7,
    padding: 7,
  },
  suggestionName: { fontSize: 12, fontWeight: '700', color: COLORS.text },
  suggestionMeta: { fontSize: 10.5, color: COLORS.muted },
  includeBtn: {
    backgroundColor: '#7c3aed',
    borderRadius: 6,
    paddingVertical: 5,
    paddingHorizontal: 9,
  },
  includeBtnText: { fontSize: 11, fontWeight: '700', color: COLORS.white },
  recommendBox: {
    borderWidth: 1,
    borderColor: '#99f6e4',
    backgroundColor: '#f0fdfa',
    borderRadius: 8,
    padding: 9,
    gap: 7,
  },
  recommendHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  sectionSubTitle: { fontSize: 11.5, fontWeight: '700', color: '#0f766e' },
  restoreLink: { fontSize: 11, fontWeight: '700', color: COLORS.accent },
  recommendCard: {
    borderWidth: 1,
    borderColor: '#ccfbf1',
    backgroundColor: COLORS.white,
    borderRadius: 7,
    padding: 8,
    gap: 4,
  },
  prioAltaBadge: { backgroundColor: '#fef2f2', borderColor: '#dc2626' },
  prioAltaText: { color: '#dc2626' },
  prioNormBadge: { backgroundColor: '#eff6ff', borderColor: '#1d4ed8' },
  prioNormText: { color: '#1d4ed8' },
  filterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  filterChip: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 999,
    paddingVertical: 4,
    paddingHorizontal: 9,
    backgroundColor: COLORS.panel2,
  },
  filterChipActive: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  filterChipText: { fontSize: 11, fontWeight: '600', color: COLORS.text },
  filterChipTextActive: { color: COLORS.white },
  visitList: {
    gap: 8,
  },
  visitCard: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 9,
    backgroundColor: COLORS.panel2,
    gap: 4,
  },
  visitHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  visitName: { fontSize: 12.5, fontWeight: '700', color: COLORS.text, flex: 1 },
  statusBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  statusBadgeText: { fontSize: 10.5, fontWeight: '700' },
  visitMeta: { fontSize: 11, color: COLORS.muted },
  visitReasons: { fontSize: 10.5, color: COLORS.textSecondary },
  visitActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  miniOkBtn: {
    borderWidth: 1,
    borderColor: '#15803d',
    borderRadius: 6,
    paddingVertical: 4,
    paddingHorizontal: 8,
    backgroundColor: '#f0fdf4',
  },
  miniOkText: { fontSize: 11, fontWeight: '700', color: '#15803d' },
  miniWarnBtn: {
    borderWidth: 1,
    borderColor: '#dc2626',
    borderRadius: 6,
    paddingVertical: 4,
    paddingHorizontal: 8,
    backgroundColor: '#fef2f2',
  },
  miniWarnText: { fontSize: 11, fontWeight: '700', color: '#dc2626' },
  miniNeutralBtn: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 6,
    paddingVertical: 4,
    paddingHorizontal: 8,
    backgroundColor: COLORS.white,
  },
  miniNeutralText: { fontSize: 11, fontWeight: '600', color: COLORS.text },
  btnDisabled: { opacity: 0.4 },
  emptyHint: { fontSize: 11.5, color: COLORS.muted, lineHeight: 16 },
  clearBtn: {
    borderWidth: 1,
    borderColor: 'rgba(207, 34, 46, 0.4)',
    borderRadius: 7,
    paddingVertical: 7,
    alignItems: 'center',
    backgroundColor: '#fff5f5',
  },
  clearBtnText: { fontSize: 11.5, fontWeight: '600', color: COLORS.dest },
  clinicalNote: {
    fontSize: 10.5,
    color: COLORS.muted,
    lineHeight: 14,
  },
});
