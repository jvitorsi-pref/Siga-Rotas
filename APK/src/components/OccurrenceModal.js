import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  TextInput,
  ScrollView,
  StyleSheet,
} from 'react-native';
import {
  ACOES_COLABORATIVAS,
  CATEGORIAS_OCORRENCIA,
  CLASSIFICACOES,
  CLASSIFICACAO_META,
  STATUS_OCORRENCIA,
  TEMPORALIDADES,
  obterCategoriaExibicao,
} from '../ocorrencias/catalogo.js';
import { COLORS } from '../theme/colors';
import { OccurrenceCategoryIcon } from './OccurrenceCategoryIcon.js';

const COR_CLASSIFICACAO = {
  [CLASSIFICACOES.INFORMATIVO]: '#2563eb',
  [CLASSIFICACOES.PENALIZA]: '#d97706',
  [CLASSIFICACOES.EVITA]: '#dc2626',
};

const ROTULO_STATUS = {
  [STATUS_OCORRENCIA.ATIVA]: 'Ativa',
  [STATUS_OCORRENCIA.EM_ANALISE]: 'Em análise',
  [STATUS_OCORRENCIA.RESOLVIDA]: 'Resolvida',
  [STATUS_OCORRENCIA.EXPIRADA]: 'Expirada',
};

const PASSOS_TITULOS = [
  '1. O que você encontrou?',
  '2. Qual o impacto no trajeto?',
  '3. Qual a duração estimada?',
  '4. Onde está a ocorrência?',
  '5. Observação e envio',
];

export function OccurrenceModal({
  visible,
  mode, // 'create' | 'detail'
  draftKey = null,
  initialStep = 1,
  segmentoPreview,
  coordinate,
  ocorrencia,
  usuarioId,
  submitting = false,
  errorText = null,
  onClose,
  onStartPickPoint,
  onSubmitCreate,
  onInteract,
  onFocusCoordinate,
}) {
  const [step, setStep] = useState(initialStep || 1);
  const [categoria, setCategoria] = useState(CATEGORIAS_OCORRENCIA[0].id);
  const [classificacao, setClassificacao] = useState(
    CATEGORIAS_OCORRENCIA[0].classificacaoPadrao || CLASSIFICACOES.PENALIZA,
  );
  const [temporalidade, setTemporalidade] = useState(
    CATEGORIAS_OCORRENCIA[0].temporalidadePadrao || TEMPORALIDADES.TEMPORARIA,
  );
  const [descricao, setDescricao] = useState('');
  const [featureIdPreferido, setFeatureIdPreferido] = useState(null);

  useEffect(() => {
    const catPadrao = CATEGORIAS_OCORRENCIA[0];
    setCategoria(catPadrao.id);
    setClassificacao(catPadrao.classificacaoPadrao || CLASSIFICACOES.PENALIZA);
    setTemporalidade(catPadrao.temporalidadePadrao || TEMPORALIDADES.TEMPORARIA);
    setDescricao('');
    setStep(1);
    setFeatureIdPreferido(null);
  }, [draftKey]);

  useEffect(() => {
    if (segmentoPreview?.principal?.featureId != null) {
      setFeatureIdPreferido(segmentoPreview.principal.featureId);
    }
  }, [segmentoPreview]);

  useEffect(() => {
    if (visible && initialStep >= 1 && initialStep <= 5) {
      setStep(initialStep);
    }
  }, [visible, initialStep]);

  if (!visible) return null;

  const principal =
    (segmentoPreview?.candidatos || []).find(
      (c) => String(c.featureId) === String(featureIdPreferido),
    ) || segmentoPreview?.principal || null;

  const latPonto = principal?.latitude ?? coordinate?.lat ?? null;
  const lonPonto = principal?.longitude ?? coordinate?.lon ?? null;
  const pontoDefinido =
    latPonto != null &&
    lonPonto != null &&
    Number.isFinite(Number(latPonto)) &&
    Number.isFinite(Number(lonPonto));

  const catSelecionada =
    CATEGORIAS_OCORRENCIA.find((c) => c.id === categoria) || CATEGORIAS_OCORRENCIA[0];
  const clsSelecionada = CLASSIFICACAO_META[classificacao] || CLASSIFICACAO_META[CLASSIFICACOES.PENALIZA];

  const catInfo = ocorrencia ? obterCategoriaExibicao(ocorrencia.categoria) : null;
  const loc = ocorrencia?.localizacao || ocorrencia || {};
  const contadores = ocorrencia?.contadores || {};
  const interacoes = Array.isArray(ocorrencia?.interacoes) ? ocorrencia.interacoes : [];
  const minhaInteracao = interacoes.find((i) => i.usuarioId === usuarioId)?.tipo || null;
  const jaVotouConfirmar = minhaInteracao === ACOES_COLABORATIVAS.CONFIRMAR;
  const jaVotouResolver = minhaInteracao === ACOES_COLABORATIVAS.RESOLVER;
  const jaVotouContestar = minhaInteracao === ACOES_COLABORATIVAS.CONTESTAR;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={{ flex: 1, marginRight: 8 }}>
              <Text style={styles.headerTitle}>
                {mode === 'create' ? 'Sinalizar ocorrência na via' : 'Detalhes da ocorrência'}
              </Text>
              {mode === 'create' && (
                <Text style={styles.stepSubtitle}>
                  Passo {step} de 5 · {PASSOS_TITULOS[step - 1]}
                </Text>
              )}
            </View>
            <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
              <Text style={styles.closeText}>✕</Text>
            </TouchableOpacity>
          </View>

          {mode === 'create' && (
            <View style={styles.progressRow}>
              {[1, 2, 3, 4, 5].map((n) => (
                <View
                  key={n}
                  style={[
                    styles.progressBar,
                    n === step && styles.progressBarActive,
                    n < step && styles.progressBarDone,
                  ]}
                />
              ))}
            </View>
          )}

          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollBody}>
            {mode === 'create' ? (
              <>
                {step === 1 && (
                  <>
                    <Text style={styles.stepPrompt}>Escolha a categoria da ocorrência:</Text>
                    <View style={styles.cardsList}>
                      {CATEGORIAS_OCORRENCIA.map((cat) => {
                        const ativo = categoria === cat.id;
                        return (
                          <TouchableOpacity
                            key={cat.id}
                            style={[
                              styles.catCard,
                              ativo && {
                                borderColor: cat.corCard || COLORS.accent,
                                backgroundColor: cat.corFundo || '#f0fdf4',
                              },
                            ]}
                            onPress={() => {
                              setCategoria(cat.id);
                              setClassificacao(cat.classificacaoPadrao);
                              setTemporalidade(cat.temporalidadePadrao);
                            }}
                          >
                            <View
                              style={[
                                styles.catBadge,
                                {
                                  backgroundColor: cat.corFundo || cat.fundo || '#f1f5f9',
                                  borderColor: cat.corCard || cat.cor || COLORS.border,
                                },
                              ]}
                            >
                              <OccurrenceCategoryIcon
                                categoriaId={cat.id}
                                size={14}
                                color={cat.corCard || cat.cor || COLORS.accent}
                              />
                            </View>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.catTitle}>{cat.rotulo}</Text>
                              {!!cat.descricao && <Text style={styles.catDesc}>{cat.descricao}</Text>}
                            </View>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                    <View style={styles.navRow}>
                      <TouchableOpacity style={styles.primaryBtnFlex} onPress={() => setStep(2)}>
                        <Text style={styles.primaryBtnText}>Avançar</Text>
                      </TouchableOpacity>
                    </View>
                  </>
                )}

                {step === 2 && (
                  <>
                    <Text style={styles.stepPrompt}>Como essa ocorrência afeta o deslocamento?</Text>
                    <View style={styles.colList}>
                      {Object.values(CLASSIFICACOES).map((cls) => {
                        const meta = CLASSIFICACAO_META[cls];
                        const ativo = classificacao === cls;
                        const cor = COR_CLASSIFICACAO[cls] || COLORS.accent;
                        return (
                          <TouchableOpacity
                            key={cls}
                            style={[styles.clsRow, ativo && { borderColor: cor, backgroundColor: '#f8fafc' }]}
                            onPress={() => setClassificacao(cls)}
                          >
                            <View style={[styles.clsDot, { backgroundColor: cor }]} />
                            <View style={{ flex: 1 }}>
                              <Text style={styles.clsTitle}>{meta.rotulo}</Text>
                              <Text style={styles.clsDesc}>{meta.resumo}</Text>
                            </View>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                    <View style={styles.navRow}>
                      <TouchableOpacity style={styles.navBackBtn} onPress={() => setStep(1)}>
                        <Text style={styles.secondaryBtnText}>Voltar</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.primaryBtnFlex} onPress={() => setStep(3)}>
                        <Text style={styles.primaryBtnText}>Avançar</Text>
                      </TouchableOpacity>
                    </View>
                  </>
                )}

                {step === 3 && (
                  <>
                    <Text style={styles.stepPrompt}>Informe se a condição é temporária ou permanente:</Text>
                    <View style={styles.colList}>
                      <TouchableOpacity
                        style={[
                          styles.durCard,
                          temporalidade === TEMPORALIDADES.TEMPORARIA && styles.durCardActive,
                        ]}
                        onPress={() => setTemporalidade(TEMPORALIDADES.TEMPORARIA)}
                      >
                        <Text style={styles.clsTitle}>Temporária</Text>
                        <Text style={styles.clsDesc}>
                          Situação passageira (obra, bloqueio pontual ou animal solto).
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[
                          styles.durCard,
                          temporalidade === TEMPORALIDADES.PERMANENTE && styles.durCardActive,
                        ]}
                        onPress={() => setTemporalidade(TEMPORALIDADES.PERMANENTE)}
                      >
                        <Text style={styles.clsTitle}>Permanente</Text>
                        <Text style={styles.clsDesc}>
                          Característica física da via (escada, declive forte ou piso irregular).
                        </Text>
                      </TouchableOpacity>
                    </View>
                    <View style={styles.navRow}>
                      <TouchableOpacity style={styles.navBackBtn} onPress={() => setStep(2)}>
                        <Text style={styles.secondaryBtnText}>Voltar</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.primaryBtnFlex} onPress={() => setStep(4)}>
                        <Text style={styles.primaryBtnText}>Avançar</Text>
                      </TouchableOpacity>
                    </View>
                  </>
                )}

                {step === 4 && (
                  <>
                    <Text style={styles.stepPrompt}>
                      Marque o ponto exato sobre uma via no mapa (registro pontual):
                    </Text>
                    <View style={styles.streetBox}>
                      <Text style={styles.streetLabel}>Local selecionado</Text>
                      {pontoDefinido ? (
                        <>
                          <Text style={styles.streetValue}>
                            {principal?.logradouro || 'Via identificada no mapa'}
                          </Text>
                          <Text style={styles.streetHint}>
                            Ponto: {Number(latPonto).toFixed(6)}, {Number(lonPonto).toFixed(6)}
                            {principal?.distanciaAoEixoM != null
                              ? ` · distância até a rua: ${Math.round(principal.distanciaAoEixoM * 10) / 10} m`
                              : ''}
                          </Text>
                        </>
                      ) : (
                        <Text style={styles.streetHint}>
                          Nenhum ponto definido ainda. Toque abaixo para posicionar no mapa.
                        </Text>
                      )}
                      {segmentoPreview?.temRuasProximas && (segmentoPreview?.candidatos?.length || 0) > 1 && (
                        <View style={{ marginTop: 6 }}>
                          <Text style={styles.streetHint}>Vias próximas encontradas:</Text>
                          <View style={styles.chipsWrap}>
                            {segmentoPreview.candidatos.map((cand) => {
                              const ativo = String(cand.featureId) === String(principal?.featureId);
                              return (
                                <TouchableOpacity
                                  key={String(cand.featureId)}
                                  style={[styles.chip, ativo && styles.chipActive]}
                                  onPress={() => setFeatureIdPreferido(cand.featureId)}
                                >
                                  <Text style={[styles.chipText, ativo && styles.chipTextActive]}>
                                    {cand.logradouro || `Trecho #${cand.featureId}`} ({Math.round(cand.distanciaAoEixoM ?? 0)} m)
                                  </Text>
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        </View>
                      )}
                    </View>

                    <TouchableOpacity
                      style={styles.pickMapBtn}
                      onPress={() => onStartPickPoint?.()}
                    >
                      <Text style={styles.pickMapBtnText}>
                        {pontoDefinido ? 'Alterar ponto no mapa' : 'Selecionar local no mapa'}
                      </Text>
                    </TouchableOpacity>

                    {!!errorText && <Text style={styles.errorText}>{errorText}</Text>}

                    <View style={styles.navRow}>
                      <TouchableOpacity style={styles.navBackBtn} onPress={() => setStep(3)}>
                        <Text style={styles.secondaryBtnText}>Voltar</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.primaryBtnFlex, !pontoDefinido && styles.disabledBtn]}
                        disabled={!pontoDefinido}
                        onPress={() => setStep(5)}
                      >
                        <Text style={styles.primaryBtnText}>Avançar</Text>
                      </TouchableOpacity>
                    </View>
                  </>
                )}

                {step === 5 && (
                  <>
                    <View style={styles.summaryBox}>
                      <Text style={styles.streetLabel}>Resumo do registro pontual</Text>
                      <Text style={styles.summaryLine}>
                        <Text style={styles.summaryBold}>{catSelecionada.rotulo}</Text> · {clsSelecionada.rotulo}
                      </Text>
                      <Text style={styles.streetHint}>
                        Duração: {temporalidade === TEMPORALIDADES.PERMANENTE ? 'Permanente' : 'Temporária'} · Via: {principal?.logradouro || 'Via da rede'}
                      </Text>
                      {pontoDefinido && (
                        <Text style={styles.streetHint}>
                          Coordenadas: {Number(latPonto).toFixed(6)}, {Number(lonPonto).toFixed(6)}
                        </Text>
                      )}
                    </View>

                    <Text style={styles.fieldLabel}>Observação (opcional)</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="Ex.: degrau alto na esquina ou passagem bloqueada"
                      placeholderTextColor={COLORS.muted}
                      value={descricao}
                      onChangeText={setDescricao}
                      maxLength={240}
                    />

                    {!!errorText && <Text style={styles.errorText}>{errorText}</Text>}

                    <View style={styles.navRow}>
                      <TouchableOpacity
                        style={styles.navBackBtn}
                        disabled={submitting}
                        onPress={() => setStep(4)}
                      >
                        <Text style={styles.secondaryBtnText}>Voltar</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.primaryBtnFlex, (submitting || !pontoDefinido) && styles.disabledBtn]}
                        disabled={submitting || !pontoDefinido}
                        onPress={() => {
                          onSubmitCreate?.({
                            categoria,
                            classificacao,
                            temporalidade,
                            escopoGeometria: 'ponto',
                            tipoGeometria: 'Point',
                            descricao: descricao.trim(),
                            latitude: latPonto,
                            longitude: lonPonto,
                            featureIdPreferido: principal?.featureId ?? featureIdPreferido ?? null,
                          });
                        }}
                      >
                        <Text style={styles.primaryBtnText}>
                          {submitting ? 'Registrando…' : 'Registrar ocorrência'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </>
                )}
              </>
            ) : ocorrencia ? (
              <>
                <View style={styles.detailBadges}>
                  <View
                    style={[
                      styles.badge,
                      {
                        backgroundColor:
                          COR_CLASSIFICACAO[ocorrencia.classificacao] || COLORS.accent,
                      },
                    ]}
                  >
                    <Text style={styles.badgeText}>
                      {CLASSIFICACAO_META[ocorrencia.classificacao]?.rotulo || ocorrencia.classificacao}
                    </Text>
                  </View>
                  <View style={styles.badgeNeutral}>
                    <Text style={styles.badgeNeutralText}>
                      {ROTULO_STATUS[ocorrencia.status] || ocorrencia.status}
                    </Text>
                  </View>
                </View>

                <View style={styles.detailTitleRow}>
                  <View
                    style={[
                      styles.detailCatIcon,
                      {
                        backgroundColor: catInfo?.corFundo || catInfo?.fundo || '#f1f5f9',
                        borderColor: catInfo?.corCard || catInfo?.cor || COLORS.border,
                      },
                    ]}
                  >
                    <OccurrenceCategoryIcon
                      categoriaId={catInfo?.id || ocorrencia.categoria}
                      size={13}
                      color={catInfo?.corCard || catInfo?.cor || COLORS.accent}
                    />
                  </View>
                  <Text style={styles.detailTitle}>
                    {catInfo?.rotulo || ocorrencia.categoria}
                  </Text>
                </View>
                {!!catInfo?.legado && (
                  <Text style={styles.streetHint}>
                    Categoria anterior preservada apenas para consulta histórica.
                  </Text>
                )}
                <Text style={styles.detailStreet}>
                  {loc.logradouro || 'Via da rede municipal'}
                </Text>
                {!!ocorrencia.descricao && (
                  <Text style={styles.detailDesc}>{ocorrencia.descricao}</Text>
                )}

                <View style={styles.votesBox}>
                  <Text style={styles.votesText}>
                    Confirmações: {contadores.confirmacoes ?? 1} · Resoluções:{' '}
                    {contadores.resolvida ?? 0} · Contestações:{' '}
                    {contadores.contestacoes ?? 0}
                  </Text>
                  <Text style={styles.streetHint}>
                    Tipo:{' '}
                    {ocorrencia.temporalidade === TEMPORALIDADES.PERMANENTE
                      ? 'Permanente'
                      : 'Temporária'}
                  </Text>
                </View>

                {!!errorText && <Text style={styles.errorText}>{errorText}</Text>}

                <View style={styles.colList}>
                  <TouchableOpacity
                    style={[styles.actionBtn, jaVotouConfirmar && styles.disabledBtn]}
                    disabled={submitting || jaVotouConfirmar}
                    onPress={() => onInteract?.(ocorrencia.id, ACOES_COLABORATIVAS.CONFIRMAR)}
                  >
                    <Text style={styles.actionBtnText}>
                      {jaVotouConfirmar ? '✓ Já confirmado por você' : 'Confirmar ocorrência'}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.actionBtn, jaVotouResolver && styles.disabledBtn]}
                    disabled={submitting || jaVotouResolver}
                    onPress={() => onInteract?.(ocorrencia.id, ACOES_COLABORATIVAS.RESOLVER)}
                  >
                    <Text style={styles.actionBtnText}>
                      {jaVotouResolver ? '✓ Resolução já registrada' : 'Sinalizar como resolvida'}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.actionBtn, jaVotouContestar && styles.disabledBtn]}
                    disabled={submitting || jaVotouContestar}
                    onPress={() => onInteract?.(ocorrencia.id, ACOES_COLABORATIVAS.CONTESTAR)}
                  >
                    <Text style={styles.actionBtnText}>
                      {jaVotouContestar ? '✓ Contestação registrada' : 'Contestar informação'}
                    </Text>
                  </TouchableOpacity>

                  {typeof onFocusCoordinate === 'function' &&
                    loc.latitude != null &&
                    loc.longitude != null && (
                      <TouchableOpacity
                        style={styles.secondaryBtn}
                        onPress={() =>
                          onFocusCoordinate({
                            latitude: loc.latitude,
                            longitude: loc.longitude,
                          })
                        }
                      >
                        <Text style={styles.secondaryBtnText}>Centralizar no mapa</Text>
                      </TouchableOpacity>
                    )}
                </View>
              </>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'flex-end',
  },
  card: {
    backgroundColor: COLORS.panel,
    borderTopLeftRadius: 14,
    borderTopRightRadius: 14,
    maxHeight: '88%',
    borderTopWidth: 1,
    borderColor: COLORS.border,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  headerTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.text,
  },
  stepSubtitle: {
    fontSize: 11.5,
    color: COLORS.accent,
    fontWeight: '600',
    marginTop: 2,
  },
  progressRow: {
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  progressBar: {
    flex: 1,
    height: 4,
    borderRadius: 999,
    backgroundColor: COLORS.border,
  },
  progressBarDone: {
    backgroundColor: '#86efac',
  },
  progressBarActive: {
    backgroundColor: COLORS.accent,
  },
  closeBtn: {
    padding: 6,
  },
  closeText: {
    fontSize: 16,
    color: COLORS.muted,
    fontWeight: '700',
  },
  scroll: {
    flexGrow: 0,
  },
  scrollBody: {
    padding: 16,
    gap: 10,
  },
  stepPrompt: {
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.text,
  },
  cardsList: {
    gap: 7,
  },
  catCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderRadius: 9,
    paddingVertical: 8,
    paddingHorizontal: 10,
    backgroundColor: COLORS.panel,
  },
  catBadge: {
    width: 24,
    height: 24,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  catTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.text,
  },
  catDesc: {
    fontSize: 11,
    color: COLORS.muted,
    marginTop: 1,
  },
  durCard: {
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderRadius: 9,
    padding: 11,
    backgroundColor: COLORS.panel,
    gap: 2,
  },
  durCardActive: {
    borderColor: COLORS.accent,
    backgroundColor: '#f0fdf4',
  },
  pickMapBtn: {
    borderWidth: 1.5,
    borderColor: COLORS.accent,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
    backgroundColor: '#f0fdf4',
  },
  pickMapBtnText: {
    color: COLORS.accent,
    fontSize: 13,
    fontWeight: '700',
  },
  summaryBox: {
    backgroundColor: COLORS.panel2,
    borderColor: COLORS.border,
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    gap: 3,
  },
  summaryLine: {
    fontSize: 13,
    color: COLORS.text,
  },
  summaryBold: {
    fontWeight: '700',
  },
  navRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 6,
  },
  navBackBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 8,
    paddingVertical: 11,
    alignItems: 'center',
    backgroundColor: COLORS.panel,
  },
  primaryBtnFlex: {
    flex: 1.6,
    backgroundColor: COLORS.accent,
    borderRadius: 8,
    paddingVertical: 11,
    alignItems: 'center',
  },
  streetBox: {
    backgroundColor: COLORS.panel2,
    borderColor: COLORS.border,
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
  },
  streetLabel: {
    fontSize: 10.5,
    textTransform: 'uppercase',
    color: COLORS.muted,
    fontWeight: '700',
  },
  streetValue: {
    fontSize: 13.5,
    fontWeight: '700',
    color: COLORS.text,
    marginTop: 2,
  },
  streetHint: {
    fontSize: 11,
    color: COLORS.muted,
    marginTop: 2,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.text,
    marginTop: 4,
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 6,
  },
  chip: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 14,
    paddingVertical: 5,
    paddingHorizontal: 10,
    backgroundColor: COLORS.panel,
  },
  chipActive: {
    borderColor: COLORS.accent,
    backgroundColor: COLORS.accent,
  },
  chipText: {
    fontSize: 11.5,
    color: COLORS.textSecondary,
  },
  chipTextActive: {
    color: '#ffffff',
    fontWeight: '700',
  },
  colList: {
    gap: 6,
  },
  clsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 10,
    backgroundColor: COLORS.panel,
  },
  clsDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  clsTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.text,
  },
  clsDesc: {
    fontSize: 11,
    color: COLORS.muted,
  },
  input: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 12.5,
    color: COLORS.text,
    backgroundColor: COLORS.panel,
  },
  errorText: {
    color: COLORS.err,
    fontSize: 12,
    fontWeight: '600',
  },
  primaryBtnText: {
    color: '#ffffff',
    fontSize: 13.5,
    fontWeight: '700',
  },
  disabledBtn: {
    opacity: 0.55,
  },
  detailBadges: {
    flexDirection: 'row',
    gap: 6,
    flexWrap: 'wrap',
  },
  badge: {
    borderRadius: 6,
    paddingVertical: 3,
    paddingHorizontal: 8,
  },
  badgeText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '700',
  },
  badgeNeutral: {
    borderRadius: 6,
    paddingVertical: 3,
    paddingHorizontal: 8,
    backgroundColor: COLORS.panel2,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  badgeNeutralText: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  detailTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  detailCatIcon: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailTitle: {
    fontSize: 15.5,
    fontWeight: '700',
    color: COLORS.text,
    flex: 1,
  },
  detailStreet: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.accent,
  },
  detailDesc: {
    fontSize: 12.5,
    color: COLORS.textSecondary,
    backgroundColor: COLORS.panel2,
    padding: 9,
    borderRadius: 7,
  },
  votesBox: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 9,
    backgroundColor: COLORS.panel2,
  },
  votesText: {
    fontSize: 12,
    color: COLORS.text,
    fontWeight: '600',
  },
  actionBtn: {
    borderWidth: 1,
    borderColor: COLORS.accent,
    borderRadius: 8,
    paddingVertical: 9,
    alignItems: 'center',
    backgroundColor: '#f2f8f4',
  },
  actionBtnText: {
    color: COLORS.accent,
    fontSize: 12.5,
    fontWeight: '700',
  },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 8,
    paddingVertical: 9,
    alignItems: 'center',
    backgroundColor: COLORS.panel,
  },
  secondaryBtnText: {
    color: COLORS.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
});
