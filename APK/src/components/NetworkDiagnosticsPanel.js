/**
 * PAINEL DA REDE VIÁRIA E DIAGNÓSTICO DO GRAFO
 * ============================================
 *
 * Exibe os metadados da rede carregada (`siga:SIGA_EIXO_LOG_OFICIAL_E_NAO`),
 * o estado da conexão com o backend Node.js (direto ou via `ApiProxy.ashx`),
 * a configuração opcional do endereço do servidor no dispositivo e o diagnóstico
 * completo da construção do grafo topológico.
 */

import React, { useState } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
} from 'react-native';
import { COLORS } from '../theme/colors.js';
import { apresentarRede } from '../utils/networkPresentation.js';

export function NetworkDiagnosticsPanel({
  meta,
  diagnostics,
  syncing,
  operacao,
  feedback,
  onRetry,
  onCheckUpdates,
  onRefreshWfs,
  onSaveApiUrl,
}) {
  const [diagOpen, setDiagOpen] = useState(false);
  const [serverConfigOpen, setServerConfigOpen] = useState(false);
  const [apiUrlDraft, setApiUrlDraft] = useState(null);

  if (!meta) {
    return (
      <View style={styles.block}>
        <Text style={styles.blockTitle}>Mapa de ruas</Text>
        {feedback?.kind === 'err' ? <>
          <Text accessibilityRole="alert" style={styles.errorText}>{feedback.text}</Text>
          <TouchableOpacity accessibilityRole="button" style={styles.syncBtn} disabled={syncing} onPress={onRetry}>
            <Text style={styles.syncBtnText}>Tentar carregar novamente</Text>
          </TouchableOpacity>
        </> : <View style={styles.loadingRow}>
          <ActivityIndicator size="small" color={COLORS.accent} />
          <Text style={styles.mutedText}>Preparando as ruas do mapa…</Text>
        </View>}
      </View>
    );
  }

  const upd = meta.update || {};
  const apresentacao = apresentarRede(meta);
  const warnings = apresentacao.avisos;
  const currentApiUrl = meta?.remoteApi?.url || '';
  const draftValue = apiUrlDraft !== null ? apiUrlDraft : currentApiUrl;

  return (
    <View style={styles.block}>
      <Text style={styles.blockTitle}>Mapa de ruas</Text>

      <View style={styles.statsGrid}>
        <Row label="Origem" value={apresentacao.fonte} />
        <Row label="Armazenamento" value={apresentacao.cache} />
        <Row label="Cálculo" value={apresentacao.calculo} />
        <Row label="Conexão" value={apresentacao.transporte} />
        {apresentacao.servidor ? <Row label="Endereço do servidor" value={apresentacao.servidor} /> : null}
        <Row label="Trechos de rua" value={Number(meta.features || 0).toLocaleString('pt-BR')} />
        <Row
          label="Atualizado às"
          value={new Date(meta.builtAt || Date.now()).toLocaleTimeString('pt-BR')}
        />
        {upd.enabled && (
          <>
            <Row
              label="Atualização automática"
              value={`a cada ${Math.round((upd.checkIntervalMs || 0) / 60000)} min`}
            />
            <Row
              label="Última verificação"
              value={
                upd.lastCheckedAt
                  ? new Date(upd.lastCheckedAt).toLocaleTimeString('pt-BR')
                  : 'pendente'
              }
            />
            {upd.lastChangeAt ? (
              <Row
                label="Ruas atualizadas em"
                value={new Date(upd.lastChangeAt).toLocaleTimeString('pt-BR')}
              />
            ) : null}
          </>
        )}
        {!upd.enabled && <Row label="Atualização automática" value="Desativada" />}
      </View>

      {warnings.length > 0 && (
        <View style={styles.warnBox}>
          {warnings.map((w, idx) => (
            <Text key={`w-${idx}`} style={styles.warnText}>
              • {w}
            </Text>
          ))}
        </View>
      )}

      {!!feedback && <Text accessibilityRole={feedback.kind === 'err' ? 'alert' : undefined}
        style={feedback.kind === 'err' ? styles.errorText : styles.mutedText}>{feedback.text}</Text>}
      {apresentacao.erros.length > 0 && (
        <View style={styles.warnBox}>
          <Text style={styles.warnText}>
            Algumas tentativas de atualização falharam. Detalhes técnicos foram salvos nos registros de suporte.
          </Text>
        </View>
      )}

      {/* Consulta e download das ruas atualizadas. */}
      <View style={styles.syncActions}>
        <TouchableOpacity
          style={[styles.syncBtn, syncing && styles.syncBtnDisabled]}
          disabled={syncing}
          accessibilityRole="button" accessibilityState={{ disabled: !!syncing, busy: !!syncing }}
          onPress={onCheckUpdates}
        >
          <Text style={styles.syncBtnText}>
            {operacao === 'verificar' ? 'Verificando atualizações…' : '↻ Verificar atualizações'}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.syncBtn, syncing && styles.syncBtnDisabled]}
          disabled={syncing}
          accessibilityRole="button" accessibilityState={{ disabled: !!syncing, busy: !!syncing }}
          onPress={onRefreshWfs}
        >
          <Text style={styles.syncBtnText}>{operacao === 'baixar' ? 'Atualizando…' : 'Atualizar ruas'}</Text>
        </TouchableOpacity>
      </View>

      {/* Configuração opcional da URL do servidor do aplicativo */}
      {typeof onSaveApiUrl === 'function' && (
        <>
          <TouchableOpacity
            style={styles.diagToggle}
            accessibilityRole="button"
            accessibilityState={{ expanded: serverConfigOpen }}
            onPress={() => {
              const next = !serverConfigOpen;
              if (next) setApiUrlDraft(currentApiUrl);
              setServerConfigOpen(next);
            }}
          >
            <Text style={styles.diagToggleText}>
              {serverConfigOpen ? '▾' : '▸'} Configurar endereço do servidor
            </Text>
          </TouchableOpacity>

          {serverConfigOpen && (
            <View style={styles.serverConfigBox}>
              <Text style={styles.serverHintText}>
                Informe o endereço do servidor fornecido pela equipe técnica (opcional). Sem servidor ou sem internet, o aplicativo funciona com os dados salvos no aparelho.
              </Text>
              <TextInput
                style={styles.serverInput}
                value={draftValue}
                onChangeText={(txt) => setApiUrlDraft(txt)}
                placeholder="https://servidor.exemplo/SigaRotas"
                placeholderTextColor={COLORS.muted}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                editable={!syncing}
              />
              <View style={styles.serverActionsRow}>
                <TouchableOpacity
                  style={[styles.syncBtn, styles.serverPrimaryBtn, syncing && styles.syncBtnDisabled]}
                  disabled={syncing}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !!syncing, busy: operacao === 'conectar' }}
                  onPress={() => onSaveApiUrl(draftValue)}
                >
                  <Text style={styles.serverPrimaryBtnText}>
                    {operacao === 'conectar' ? 'Conectando…' : 'Conectar e sincronizar'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.syncBtn, syncing && styles.syncBtnDisabled]}
                  disabled={syncing}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !!syncing }}
                  onPress={() => {
                    setApiUrlDraft('');
                    return onSaveApiUrl('');
                  }}
                >
                  <Text style={styles.syncBtnText}>Usar modo local</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </>
      )}

      {/* Resumo simples do mapa (métricas técnicas completas ficam nos logs) */}
      {diagnostics && (
        <>
          <TouchableOpacity
            style={styles.diagToggle}
            accessibilityRole="button" accessibilityState={{ expanded: diagOpen }}
            onPress={() => setDiagOpen((v) => !v)}
          >
            <Text style={styles.diagToggleText}>
              {diagOpen ? '▾' : '▸'} Resumo do mapa
            </Text>
          </TouchableOpacity>

          {diagOpen && (
            <View style={styles.statsGrid}>
              <Row label="Esquinas e pontos" value={Number(diagnostics.nodes || 0).toLocaleString('pt-BR')} />
              <Row label="Trechos de rua" value={Number(diagnostics.edges || 0).toLocaleString('pt-BR')} />
              <Row
                label="Cruzamentos"
                value={Number(diagnostics.crossings || 0).toLocaleString('pt-BR')}
              />
              <Row
                label="Áreas conectadas"
                value={Number(diagnostics.components || 0).toLocaleString('pt-BR')}
              />
              <Row label="Tempo de preparo" value={`${diagnostics.buildMs || 0} ms`} />
            </View>
          )}
        </>
      )}
    </View>
  );
}

function Row({ label, value }) {
  return (
    <View style={styles.row}>
      <Text style={styles.keyText}>{label}</Text>
      <Text style={styles.valText}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  blockTitle: {
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    color: COLORS.muted,
    fontWeight: '700',
    marginBottom: 10,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  errorText: { color: COLORS.err, fontSize: 12, marginVertical: 8 },
  mutedText: {
    color: COLORS.muted,
    fontSize: 12,
  },
  statsGrid: {
    gap: 4,
    marginTop: 4,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  keyText: {
    flex: 1,
    color: COLORS.muted,
    fontSize: 12,
  },
  valText: {
    flex: 1,
    textAlign: 'right',
    color: COLORS.textSecondary,
    fontSize: 11.5,
    fontWeight: '600',
  },
  warnBox: {
    backgroundColor: COLORS.warnBg,
    borderColor: COLORS.warnBorder,
    borderWidth: 1,
    borderRadius: 7,
    padding: 8,
    marginTop: 8,
    gap: 4,
  },
  warnText: {
    color: COLORS.warn,
    fontSize: 11.5,
  },
  syncActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  syncBtn: {
    flex: 1,
    backgroundColor: COLORS.panel2,
    borderColor: COLORS.border,
    borderWidth: 1,
    borderRadius: 7,
    paddingVertical: 8,
    paddingHorizontal: 8,
    alignItems: 'center',
  },
  syncBtnDisabled: {
    opacity: 0.5,
  },
  syncBtnText: {
    color: COLORS.textSecondary,
    fontSize: 11.5,
    fontWeight: '600',
  },
  serverConfigBox: {
    marginTop: 8,
    padding: 10,
    backgroundColor: COLORS.panel2,
    borderColor: COLORS.border,
    borderWidth: 1,
    borderRadius: 8,
    gap: 8,
  },
  serverHintText: {
    color: COLORS.muted,
    fontSize: 11,
    lineHeight: 15,
  },
  serverInput: {
    backgroundColor: COLORS.bg,
    borderColor: COLORS.border,
    borderWidth: 1,
    borderRadius: 6,
    paddingVertical: 7,
    paddingHorizontal: 10,
    color: COLORS.text,
    fontSize: 12,
  },
  serverActionsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  serverPrimaryBtn: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  serverPrimaryBtnText: {
    color: COLORS.panel,
    fontSize: 11.5,
    fontWeight: '700',
  },
  diagToggle: {
    marginTop: 12,
    paddingVertical: 4,
  },
  diagToggleText: {
    color: COLORS.muted,
    fontSize: 12,
    fontWeight: '600',
  },
});
