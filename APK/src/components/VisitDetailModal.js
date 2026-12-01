import React from 'react';
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { STATUS_VISITA } from '../planejamento/modeloVisitas.js';
import { descreverDetalhesVisita } from '../planejamento/planejamentoVisitas.js';
import { COLORS } from '../theme/colors';

export function VisitDetailModal({
  visible,
  visita,
  onClose,
  onMarkStatus,
}) {
  if (!visible || !visita) return null;
  const detalhe = descreverDetalhesVisita(visita);
  if (!detalhe) return null;

  const linhas = [
    { label: 'ID', value: detalhe.idPacienteTexto },
    { label: 'Endereço digital (Plus Code)', value: detalhe.enderecoDigitalTexto },
    { label: 'Prioridade', value: detalhe.prioridadeTexto },
    ...(detalhe.condicaoTexto ? [{ label: 'Condição', value: detalhe.condicaoTexto }] : []),
    { label: 'Última visita', value: detalhe.ultimaVisitaTexto },
    { label: 'Situação no planejamento', value: detalhe.situacaoPlanejamentoTexto },
    { label: 'Status da visita atual', value: detalhe.statusVisitaTexto },
  ];

  const alvoId = visita.id || visita.pacienteId || visita.idPaciente;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.headerTitle} numberOfLines={2}>
                {detalhe.nome}
              </Text>
              <Text style={styles.headerSub}>
                {detalhe.idPacienteTexto !== 'Não informado'
                  ? `ID ${detalhe.idPacienteTexto}`
                  : 'Base territorial'}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel="Fechar detalhes da visita"
              onPress={onClose}
            >
              <Text style={styles.closeText}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollBody}>
            <View style={styles.infoBox}>
              {linhas.map((row, idx) => (
                <View
                  key={row.label}
                  style={[styles.infoRow, idx === linhas.length - 1 && styles.infoRowLast]}
                >
                  <Text style={styles.infoLabel}>{row.label}</Text>
                  <Text style={styles.infoValue}>{row.value}</Text>
                </View>
              ))}
            </View>

            <View style={styles.actionsWrap}>
              <TouchableOpacity
                style={styles.btnRealizada}
                accessibilityRole="button"
                onPress={() => onMarkStatus?.(alvoId, STATUS_VISITA.REALIZADA)}
              >
                <Text style={styles.btnRealizadaText}>✓ Visita realizada</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.btnNaoRealizada}
                accessibilityRole="button"
                onPress={() => onMarkStatus?.(alvoId, STATUS_VISITA.NAO_REALIZADA)}
              >
                <Text style={styles.btnNaoRealizadaText}>✕ Visita não realizada</Text>
              </TouchableOpacity>
            </View>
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
    maxHeight: '86%',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.text,
  },
  headerSub: {
    fontSize: 12,
    color: COLORS.muted,
    marginTop: 2,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.panel2,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  closeText: {
    fontSize: 16,
    color: COLORS.text,
    fontWeight: '700',
  },
  scroll: {
    maxHeight: 520,
  },
  scrollBody: {
    padding: 16,
    gap: 14,
  },
  infoBox: {
    backgroundColor: COLORS.panel2,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#e5e7eb',
  },
  infoRowLast: {
    borderBottomWidth: 0,
  },
  infoLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.muted,
    flexShrink: 0,
  },
  infoValue: {
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.text,
    textAlign: 'right',
    flex: 1,
  },
  actionsWrap: {
    gap: 10,
  },
  btnRealizada: {
    minHeight: 48,
    borderRadius: 10,
    backgroundColor: '#15803d',
    borderWidth: 1,
    borderColor: '#15803d',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  btnRealizadaText: {
    color: COLORS.white,
    fontSize: 14.5,
    fontWeight: '700',
  },
  btnNaoRealizada: {
    minHeight: 48,
    borderRadius: 10,
    backgroundColor: '#fef2f2',
    borderWidth: 1.5,
    borderColor: '#dc2626',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  btnNaoRealizadaText: {
    color: '#b91c1c',
    fontSize: 14.5,
    fontWeight: '700',
  },
});
