/** Ciclo de vida e comandos do painel; comunica em linguagem simples e registra eventos técnicos nos logs. */
import { normalizarApiUrl, resolverTipoTransporteApi } from '../config/apiConfig.js';

export function criarPainelRede({ service, logger = null, aoMudar = () => {} }) {
  let aberto = false, descartado = false, unsubscribe = null, operacao = null, feedback = null;
  function emitir() {
    if (descartado) return;
    aoMudar({ features: service.state?.features || [], meta: service.getNetworkMeta(),
      diagnostics: service.getDiagnostics(), operacao, feedback });
  }
  function registrarDiagnosticoEmLog(acao) {
    try {
      const meta = service.getNetworkMeta?.();
      const diag = service.getDiagnostics?.();
      logger?.info?.('mapa', `rede_${acao}_ok`, `Rede viária processada (${acao}).`, {
        eixos: service.state?.features?.length || 0,
        origem: meta?.source || null,
        backendSource: meta?.backendSource || null,
        strategy: meta?.strategy || null,
        cacheStatus: meta?.cache?.status || null,
        nodes: diag?.nodes ?? null,
        edges: diag?.edges ?? null,
        crossings: diag?.crossings ?? null,
        components: diag?.components ?? null,
        buildMs: diag?.buildMs ?? null,
      });
    } catch {
      /* logging nunca interrompe o painel */
    }
  }
  async function executar(acao) {
    if (descartado || !aberto) return { ok: false, cancelado: true };
    if (!['carregar', 'verificar', 'baixar'].includes(acao)) return { ok: false, codigo: 'ACAO_INVALIDA' };
    if (operacao) return { ok: false, ocupado: true };
    operacao = acao;
    feedback = {
      kind: 'busy',
      text:
        acao === 'carregar'
          ? 'Carregando ruas do mapa…'
          : acao === 'verificar'
            ? 'Verificando atualizações das ruas…'
            : 'Atualizando ruas do mapa…',
    };
    emitir();
    try {
      let resultado;
      if (acao === 'carregar') resultado = await service.ensureReady();
      else if (acao === 'verificar') resultado = await service.checkForChanges({ deep: true });
      else resultado = await service.refreshFromWfs();
      if (descartado) return { ok: false, cancelado: true };
      if (acao === 'carregar') service.startAutoUpdate();
      registrarDiagnosticoEmLog(acao);
      feedback = { kind: 'ok', text: acao === 'carregar'
        ? `Mapa pronto (${service.state.features.length.toLocaleString('pt-BR')} trechos de rua).`
        : acao === 'verificar' ? (resultado.reason || (resultado.changed ? 'Ruas do mapa atualizadas.' : 'Nenhuma alteração encontrada.'))
          : 'Ruas do mapa atualizadas com sucesso.' };
      return { ok: true, resultado };
    } catch (erro) {
      if (descartado) return { ok: false, cancelado: true };
      logger?.error?.('mapa', `rede_${acao}_falha`, `Falha técnica ao ${acao} rede viária.`, erro);
      feedback = {
        kind: 'err',
        text:
          acao === 'carregar'
            ? 'Não foi possível carregar as ruas do mapa. Verifique sua conexão e tente novamente.'
            : 'Não foi possível atualizar as ruas do mapa no momento. Os dados salvos no aparelho continuam disponíveis.',
      };
      return { ok: false, message: erro?.message || feedback.text };
    } finally {
      operacao = null;
      emitir();
    }
  }
  async function configurarServidor(rawUrl) {
    if (descartado || !aberto) return { ok: false, cancelado: true };
    if (operacao) return { ok: false, ocupado: true };
    const texto = String(rawUrl || '').trim();
    if (!texto || texto.toLowerCase() === 'local') {
      await service.setRemoteApiUrl('');
      service.stopAutoUpdate?.();
      if (service.options?.allowWfs) service.startAutoUpdate?.();
      logger?.info?.('rede', 'modo_local_ativado', 'Aplicativo configurado para modo local offline.');
      feedback = { kind: 'ok', text: 'Modo local ativado neste aparelho (sem servidor remoto).' };
      emitir();
      return { ok: true, mode: 'local', url: null };
    }
    const normalized = normalizarApiUrl(texto);
    if (!normalized) {
      logger?.warn?.('rede', 'url_servidor_invalida', 'Tentativa de configurar URL de servidor inválida.');
      feedback = {
        kind: 'err',
        text: 'Endereço inválido. Informe um endereço iniciado por http:// ou https://.',
      };
      emitir();
      return { ok: false, codigo: 'URL_INVALIDA' };
    }

    operacao = 'conectar';
    feedback = { kind: 'busy', text: 'Conectando ao servidor…' };
    emitir();
    try {
      await service.setRemoteApiUrl(normalized);
      const resultado = await service.syncWithServer({ forceNetworkReload: true });
      if (descartado) return { ok: false, cancelado: true };
      service.startAutoUpdate?.();
      const transporte =
        resolverTipoTransporteApi(normalized) === 'ashx' ? 'ApiProxy.ashx' : 'API direta';
      const eixos = Number(resultado?.knownTotal ?? service.state?.features?.length ?? 0).toLocaleString('pt-BR');
      logger?.info?.('rede', 'servidor_conectado', `Conectado via ${transporte} (${resultado?.backendSource || 'node'}; ${eixos} eixos).`, {
        transporte,
        backendSource: resultado?.backendSource || 'node',
        eixos: Number(resultado?.knownTotal ?? service.state?.features?.length ?? 0),
      });
      feedback = {
        kind: 'ok',
        text: `Conectado ao servidor com sucesso (${eixos} trechos de rua disponíveis).`,
      };
      return { ok: true, mode: 'remote', url: normalized, resultado };
    } catch (erro) {
      if (descartado) return { ok: false, cancelado: true };
      logger?.error?.('rede', 'servidor_conexao_falha', 'Falha ao conectar ao servidor backend.', erro);
      feedback = {
        kind: 'err',
        text: 'Não foi possível conectar ao servidor no momento. Verifique o endereço ou tente novamente.',
      };
      return { ok: false, message: erro?.message || feedback.text };
    } finally {
      operacao = null;
      emitir();
    }
  }
  return {
    abrir() {
      if (descartado || aberto) return Promise.resolve({ ok: false, cancelado: true });
      aberto = true;
      unsubscribe = service.subscribe(emitir);
      return executar('carregar');
    },
    executar,
    configurarServidor,
    descartar() {
      if (descartado) return;
      descartado = true;
      unsubscribe?.(); unsubscribe = null;
      service.stopAutoUpdate();
    },
  };
}
