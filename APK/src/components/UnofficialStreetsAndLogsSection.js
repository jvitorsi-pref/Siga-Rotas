import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { COLORS } from '../theme/colors';

export function UnofficialStreetsAndLogsSection({
  ruasNaoOficiais = [],
  logsResumo = { total: 0, erros: 0, avisos: 0 },
  exportandoLogs = false,
  logsFeedback = null,
  onStartSelectStreet,
  onStartDrawStreet,
  onFocusRua,
  onExportRuasGeoJson,
  onDeleteRua,
  onExportLogsZip,
}) {
  const [ruasExpanded, setRuasExpanded] = useState(false);
  const iniciarSelecao = onStartSelectStreet || onStartDrawStreet;

  return (
    <View style={styles.container}>
      {/* Bloco: Ruas / passagens não oficiais locais */}
      <View style={styles.sectionBlock}>
        <TouchableOpacity
          style={styles.headerRow}
          accessibilityRole="button"
          accessibilityState={{ expanded: ruasExpanded }}
          onPress={() => setRuasExpanded((v) => !v)}
        >
          <Text style={styles.blockTitle}>
            {ruasExpanded ? '▾' : '▸'} Ruas não oficiais ({ruasNaoOficiais.length})
          </Text>
          {ruasNaoOficiais.length > 0 && (
            <TouchableOpacity
              style={styles.exportChip}
              onPress={() => onExportRuasGeoJson?.(ruasNaoOficiais)}
            >
              <Text style={styles.exportChipText}>Exportar GeoJSON</Text>
            </TouchableOpacity>
          )}
        </TouchableOpacity>

        {ruasExpanded && (
          <View style={styles.listBox}>
            <Text style={styles.hint}>
              Registro salvo localmente apenas para visualização e exportação (não altera o cálculo automático das rotas).
            </Text>
            <TouchableOpacity style={styles.drawBtn} onPress={iniciarSelecao}>
              <Text style={styles.drawBtnText}>+ Adicionar rua pelo mapa</Text>
            </TouchableOpacity>
            {ruasNaoOficiais.length === 0 ? (
              <Text style={styles.emptyText}>Nenhuma rua não oficial registrada localmente.</Text>
            ) : (
              ruasNaoOficiais.map((r) => (
                <View key={r.id} style={styles.itemCard}>
                  <View style={styles.itemTop}>
                    <Text style={styles.itemTitle}>{r.nome}</Text>
                    <Text style={styles.itemLen}>{Math.round(Number(r.extensaoMetros) || 0)} m</Text>
                  </View>
                  <Text style={styles.itemMeta}>
                    {new Date(r.dataRegistro).toLocaleString('pt-BR')}
                    {r.observacao ? ` · ${r.observacao}` : ''}
                  </Text>
                  <View style={styles.itemActions}>
                    <TouchableOpacity style={styles.miniBtn} onPress={() => onFocusRua?.(r)}>
                      <Text style={styles.miniBtnText}>Ver</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.miniBtn}
                      onPress={() => onExportRuasGeoJson?.([r])}
                    >
                      <Text style={styles.miniBtnText}>GeoJSON</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.miniBtnDanger}
                      onPress={() => onDeleteRua?.(r)}
                    >
                      <Text style={styles.miniBtnDangerText}>Excluir</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))
            )}
          </View>
        )}
      </View>

      {/* Bloco: Logs locais e pacote diagnóstico (.zip) */}
      <View style={styles.sectionBlock}>
        <View style={styles.headerRow}>
          <Text style={styles.blockTitle}>Diagnóstico e logs ({logsResumo.total || 0})</Text>
        </View>
        <Text style={styles.hint}>
          {logsResumo.total > 0
            ? `${logsResumo.total} evento(s) · ${logsResumo.erros || 0} erro(s) · ${logsResumo.avisos || 0} aviso(s)`
            : 'Nenhum evento registrado nesta sessão.'}
        </Text>
        <TouchableOpacity
          style={[styles.exportZipBtn, exportandoLogs && styles.disabledBtn]}
          disabled={exportandoLogs}
          onPress={onExportLogsZip}
        >
          <Text style={styles.exportZipBtnText}>
            {exportandoLogs ? 'Gerando pacote (.zip)…' : 'Exportar logs e diagnóstico (.zip)'}
          </Text>
        </TouchableOpacity>
        {!!logsFeedback?.text && (
          <Text
            style={[
              styles.feedbackText,
              logsFeedback.kind === 'err' ? styles.feedbackErr : styles.feedbackOk,
            ]}
          >
            {logsFeedback.text}
          </Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  sectionBlock: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    gap: 8,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  blockTitle: {
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.7,
    color: COLORS.muted,
    fontWeight: '700',
  },
  exportChip: {
    borderWidth: 1,
    borderColor: '#0d9488',
    borderRadius: 6,
    paddingVertical: 3,
    paddingHorizontal: 8,
    backgroundColor: '#f0fdfa',
  },
  exportChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0f766e',
  },
  listBox: {
    gap: 8,
  },
  hint: {
    fontSize: 11.5,
    color: COLORS.muted,
    lineHeight: 16,
  },
  drawBtn: {
    borderWidth: 1,
    borderColor: '#0d9488',
    backgroundColor: '#f0fdfa',
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
  },
  drawBtnText: {
    color: '#0f766e',
    fontSize: 12.5,
    fontWeight: '700',
  },
  emptyText: {
    fontSize: 12,
    color: COLORS.muted,
  },
  itemCard: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 8,
    padding: 9,
    backgroundColor: COLORS.panel,
    gap: 4,
  },
  itemTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  itemTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.text,
    flex: 1,
  },
  itemLen: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0f766e',
  },
  itemMeta: {
    fontSize: 11,
    color: COLORS.muted,
  },
  itemActions: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 4,
  },
  miniBtn: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 5,
    paddingVertical: 4,
    paddingHorizontal: 8,
    backgroundColor: COLORS.panel2,
  },
  miniBtnText: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.text,
  },
  miniBtnDanger: {
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 5,
    paddingVertical: 4,
    paddingHorizontal: 8,
    backgroundColor: '#fef2f2',
  },
  miniBtnDangerText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#b91c1c',
  },
  exportZipBtn: {
    borderWidth: 1,
    borderColor: COLORS.accent,
    borderRadius: 8,
    paddingVertical: 9,
    alignItems: 'center',
    backgroundColor: COLORS.panel,
  },
  exportZipBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.accent,
  },
  disabledBtn: {
    opacity: 0.55,
  },
  feedbackText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  feedbackOk: {
    color: '#047857',
  },
  feedbackErr: {
    color: '#b91c1c',
  },
});
