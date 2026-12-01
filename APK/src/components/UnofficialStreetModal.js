import React, { useEffect, useState } from 'react';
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
  calcularExtensaoGeometriaMetros,
  contarVerticesGeometria,
  normalizarGeometriaRua,
} from '../campo/ruasNaoOficiais.js';
import { COLORS } from '../theme/colors';

export function UnofficialStreetModal({
  visible,
  mode = 'create', // 'create' | 'detail'
  preview = null,
  geometry = null,
  vertices = [],
  rua = null,
  submitting = false,
  errorText = null,
  onClose,
  onReselect,
  onSubmitCreate,
  onExportGeoJson,
  onDeleteRua,
}) {
  const geomNormalizada = normalizarGeometriaRua(
    preview?.geometry ||
      preview?.geometria ||
      geometry ||
      (vertices?.length ? { type: 'LineString', coordinates: vertices } : null),
  );
  const ehViaOficial = Boolean(
    preview && (preview.oficial === true || preview.naoOficialCartografia === false),
  );
  const nomeSugeridoInicial =
    mode === 'create' &&
    preview &&
    !ehViaOficial &&
    preview.logradouro &&
    !/RUA N[ÃA]O OFICIAL/i.test(preview.logradouro)
      ? preview.logradouro
      : '';

  const [nome, setNome] = useState(nomeSugeridoInicial);
  const [observacao, setObservacao] = useState('');

  useEffect(() => {
    if (!visible) return;
    setNome(nomeSugeridoInicial);
    setObservacao('');
  }, [visible, mode, rua?.id, preview?.featureId, nomeSugeridoInicial]);

  if (!visible) return null;

  const extensaoRascunho = Math.round(
    preview?.extensaoMetros ?? calcularExtensaoGeometriaMetros(geomNormalizada),
  );
  const totalVertices = preview?.totalVertices ?? contarVerticesGeometria(geomNormalizada);
  const totalPontosDetail = contarVerticesGeometria(rua?.geometria);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.headerTitle}>
              {mode === 'create'
                ? 'Adicionar rua não oficial'
                : rua?.nome || 'Rua não oficial'}
            </Text>
            <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
              <Text style={styles.closeText}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollBody}>
            {mode === 'create' ? (
              <>
                <View style={styles.infoBox}>
                  <Text style={styles.infoTitle}>
                    {preview?.logradouro || 'Via selecionada na malha cartográfica'}
                  </Text>
                  <Text style={styles.infoText}>
                    {totalVertices} vértice(s) preservados · extensão aproximada de {extensaoRascunho} m.
                  </Text>
                  {ehViaOficial ? (
                    <Text style={styles.officialWarnText}>
                      Via oficial identificada (COD_LOG {preview.codLog}). Será salva apenas como referência local visual, sem alterar o roteamento oficial.
                    </Text>
                  ) : null}
                  <Text style={styles.infoSub}>
                    Seleção direta sobre a malha vetorial para visualização local e exportação GeoJSON (não altera o grafo oficial de rotas).
                  </Text>
                </View>

                <Text style={styles.fieldLabel}>Nome da rua / passagem</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Ex.: Viela Nova Esperança / Passagem 4"
                  placeholderTextColor={COLORS.muted}
                  value={nome}
                  onChangeText={setNome}
                  maxLength={120}
                />

                <Text style={styles.fieldLabel}>Observação (opcional)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Ex.: acesso de pedestres entre blocos"
                  placeholderTextColor={COLORS.muted}
                  value={observacao}
                  onChangeText={setObservacao}
                  maxLength={240}
                />

                {!!errorText && <Text style={styles.errorText}>{errorText}</Text>}

                <View style={styles.actionsRow}>
                  {typeof onReselect === 'function' && (
                    <TouchableOpacity
                      style={styles.secondaryBtn}
                      disabled={submitting}
                      onPress={onReselect}
                    >
                      <Text style={styles.secondaryBtnText}>Escolher outra</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={[styles.primaryBtn, styles.flexPrimary, submitting && styles.disabledBtn]}
                    disabled={submitting}
                    onPress={() => onSubmitCreate?.({ nome, observacao, geometria: geomNormalizada })}
                  >
                    <Text style={styles.primaryBtnText}>
                      {submitting ? 'Salvando…' : 'Salvar rua localmente'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : rua ? (
              <>
                <View style={styles.infoBox}>
                  <Text style={styles.infoText}>
                    Extensão: {Math.round(Number(rua.extensaoMetros) || 0)} m · {totalPontosDetail} vértice(s) · Origem: {rua.origem || 'apk'}
                  </Text>
                  <Text style={styles.infoSub}>
                    Registrada em {new Date(rua.dataRegistro).toLocaleString('pt-BR')}
                  </Text>
                </View>
                <Text style={styles.detailObs}>
                  {rua.observacao || 'Registro local para visualização e exportação GeoJSON (não altera o grafo oficial).'}
                </Text>
                <View style={styles.actionsRow}>
                  <TouchableOpacity
                    style={styles.secondaryBtn}
                    onPress={() => onExportGeoJson?.([rua])}
                  >
                    <Text style={styles.secondaryBtnText}>Exportar GeoJSON</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.dangerBtn}
                    onPress={() => onDeleteRua?.(rua)}
                  >
                    <Text style={styles.dangerBtnText}>Excluir rua</Text>
                  </TouchableOpacity>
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
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'flex-end',
  },
  card: {
    backgroundColor: COLORS.panel,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    maxHeight: '85%',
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
    flex: 1,
    marginRight: 8,
  },
  closeBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  closeText: {
    fontSize: 13,
    color: COLORS.muted,
    fontWeight: '700',
  },
  scroll: {
    maxHeight: 480,
  },
  scrollBody: {
    padding: 16,
    gap: 10,
  },
  infoBox: {
    borderWidth: 1,
    borderColor: '#99f6e4',
    backgroundColor: '#f0fdfa',
    borderRadius: 8,
    padding: 10,
    gap: 4,
  },
  infoTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.text,
  },
  infoText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#0f766e',
  },
  officialWarnText: {
    fontSize: 11.5,
    color: '#92400e',
    backgroundColor: '#fef3c7',
    paddingHorizontal: 7,
    paddingVertical: 5,
    borderRadius: 6,
    fontWeight: '600',
  },
  infoSub: {
    fontSize: 11.5,
    color: COLORS.textSecondary,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSecondary,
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
  primaryBtn: {
    backgroundColor: '#0d9488',
    borderRadius: 8,
    paddingVertical: 11,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  flexPrimary: {
    flex: 1.4,
  },
  primaryBtnText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  disabledBtn: {
    opacity: 0.55,
  },
  detailObs: {
    fontSize: 12.5,
    color: COLORS.textSecondary,
    backgroundColor: COLORS.panel2,
    padding: 10,
    borderRadius: 8,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  secondaryBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.panel,
  },
  secondaryBtnText: {
    color: COLORS.accent,
    fontSize: 12.5,
    fontWeight: '700',
  },
  dangerBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
    backgroundColor: '#fef2f2',
  },
  dangerBtnText: {
    color: '#b91c1c',
    fontSize: 12.5,
    fontWeight: '700',
  },
});
