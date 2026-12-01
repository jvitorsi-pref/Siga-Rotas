/** Rótulos em linguagem simples para o usuário; detalhes técnicos completos ficam nos logs do sistema. */
export function apresentarRede(meta) {
  const backendSource = meta?.backendSource || meta?.remoteApi?.backendSource;
  const fonteServidor =
    backendSource === 'wfs'
      ? 'Servidor do aplicativo (atualizado)'
      : backendSource === 'snapshot'
        ? 'Servidor do aplicativo (cópia local)'
        : 'Servidor do aplicativo';

  const fontes = {
    'api-node': fonteServidor,
    wfs: 'Mapa online atualizado nesta sessão',
    'wfs-cache': 'Cópia salva neste aparelho',
    snapshot: 'Mapa incluído no aplicativo',
  };
  const estados = {
    persisted: 'Salvo para abrir sem internet',
    saving: 'Salvando no aparelho…',
    'memory-only': 'Disponível apenas nesta sessão (sem espaço salvo)',
    unavailable: 'Não foi possível salvar; usando cópia temporária',
  };

  let calculo = 'No aparelho';
  if (meta?.remoteApi?.supported !== false) {
    if (meta?.remoteApi?.execution === 'remote') {
      calculo =
        backendSource === 'wfs'
          ? 'No servidor (atualizado)'
          : backendSource === 'snapshot'
            ? 'No servidor (cópia local)'
            : 'No servidor';
    } else if (meta?.remoteApi?.execution === 'local-fallback') {
      calculo = 'No aparelho (modo offline)';
    }
  }

  let transporte = 'Modo local (sem servidor configurado)';
  if (meta?.remoteApi?.configured) {
    transporte =
      meta.remoteApi.transport === 'ashx'
        ? 'Portal integrado'
        : 'Conexão direta com o servidor';
  }

  const avisosBase = Array.isArray(meta?.warnings) ? meta.warnings.map(String) : [];
  const avisosExtra = [];
  if (meta?.cache?.error) avisosExtra.push(String(meta.cache.error));
  if (meta?.remoteApi?.configured && meta.remoteApi.supported === false) {
    avisosExtra.push('O cálculo de rotas segue funcionando localmente neste aparelho.');
  } else if (
    meta?.remoteApi?.configured &&
    meta?.remoteApi?.execution === 'local-fallback' &&
    meta?.remoteApi?.lastError &&
    !avisosBase.some((w) => w.includes('offline'))
  ) {
    avisosExtra.push('Servidor indisponível no momento; operando offline com os dados salvos no aparelho.');
  }

  return {
    fonte: fontes[meta?.source] || 'Origem não informada',
    cache:
      estados[meta?.cache?.status] ||
      (meta?.source === 'snapshot' ? 'Mapa incluído no aplicativo' : 'Armazenamento não informado'),
    calculo,
    transporte,
    servidor: meta?.remoteApi?.configured ? meta.remoteApi.url || null : null,
    avisos: [...avisosBase, ...avisosExtra],
    erros: (meta?.update?.recentErrors || []).map((e) => String(e.message || e)).slice(-5),
  };
}
