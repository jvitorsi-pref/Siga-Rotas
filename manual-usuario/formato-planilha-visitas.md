# Formato da Planilha Excel (.xlsx) — Planejamento Inteligente de Visitas (ACS)

O **SIGA-Rotas** utiliza planilhas `.xlsx` como mecanismo principal de entrada, continuidade entre ciclos e retorno de trabalho do Agente Comunitário de Saúde (ACS), funcionando totalmente offline no navegador e no aplicativo Android sem depender de APIs externas.

Você pode baixar um **modelo `.xlsx` pronto** ou exportar a planilha atualizada diretamente na seção **Planejamento de visitas** (Web e APK).

---

## 1. Colunas padrão (7 colunas emitidas)

O modelo em branco e a exportação emitem exatamente as **7 colunas padrão** abaixo. Os cabeçalhos aceitam variações comuns na importação e ignoram acentos, espaços e maiúsculas/minúsculas. Colunas adicionais presentes no arquivo original também podem ser lidas normalmente.

| Coluna padrão | Variações aceitas | Obrigatória? | Formato e significado |
| --- | --- | --- | --- |
| `id_paciente` | `id`, `codigo_paciente`, `prontuario`, `cns`, `cartao_sus`, `identificador` | Recomendada | Identificador único do paciente para deduplicação e continuidade entre exportações e reimportações |
| `nome_paciente` | `nome`, `paciente`, `cidadao`, `nome_completo` | **Sim** (ou `id_paciente`) | Nome completo ou identificação do domicílio |
| `endereco_digital` | `cep_digital`, `plus_code`, `pluscode`, `codigo_plus` | **Sim** (ou `latitude` + `longitude` na importação) | Plus Code / Endereço Digital de Santo André (`8FP9+J6` ou completo `588M8FP9+J6`) |
| `ultima_visita` | `data_ultima_visita`, `ultimo_atendimento` | Opcional | Data da última visita efetivamente realizada (`DD/MM/AAAA`, `AAAA-MM-DD` ou serial Excel). Se vazia, o app indica explicitamente **"Histórico ausente"** |
| `condicao` | `condicoes`, `condicao_clinica`, `condicao_informada`, `acompanhamento`, `grupo` | Opcional | Informações ou condições relevantes cadastradas pelo ACS (o sistema nunca inventa diagnósticos) |
| `ordem_planejamento` | `ordem_visita`, `ordem`, `posicao_planejamento`, `posicao`, `sequencia` | Opcional | Número inteiro positivo (`1`, `2`, `3`…) definindo a intenção de ordem do ACS. **Vazia** significa paciente disponível na base para recomendações |
| `visitado` | `visita_realizada`, `realizada`, `concluida`, `atendido` | Opcional (padrão `NÃO`) | `SIM` quando a visita foi efetivamente realizada; `NÃO` quando ainda está pendente |

Por compatibilidade com planilhas antigas, a importação continua aceitando colunas legadas como `prioridade` (quando ausente, a prioridade é calculada automaticamente entre **Alta**, **Média** e **Baixa** conforme condição e atraso desde `ultima_visita`), `latitude`, `longitude`, `coordenadas`, `endereco`, `microarea`, `data_prevista` e `observacoes` — mantendo `latitude`/`longitude` apenas internamente, sem expor coordenadas ou `prioridade` nas 7 colunas do modelo/exportação.

---

## 2. Regras de planejamento, recomendações e controle de visitas

- **Ordem manual sob controle do ACS**: somente pacientes com `ordem_planejamento` preenchida integram a lista planejada do ciclo; o sistema **nunca** sobrescreve a ordem definida manualmente pelo ACS nem força ciclos diários/semanais fixos. É possível informar livremente a **capacidade de visitas** desejada e adicionar, remover, substituir ou reordenar (`↑`/`↓`) qualquer vaga.
- **Recomendações inteligentes transparentes**: pacientes sem `ordem_planejamento` e com `visitado = NÃO` são ranqueados considerando em conjunto:
  1. Necessidade de atenção, prioridade calculada (ou informada em planilha legada) e `condicao` cadastrada (**urgências têm precedência estrita sobre proximidade**);
  2. Tempo decorrido desde `ultima_visita` (sinalizando claramente quando o histórico estiver ausente);
  3. Proximidade geográfica aos pacientes já planejados (para formar agrupamentos eficientes de trajeto).
- **Cada recomendação exibe** nome, Endereço Digital, prioridade, condição registrada, última visita, tempo transcorrido, proximidade calculada e o motivo transparente da sugestão. O ACS pode **Aceitar**, **Recusar**, **Substituir** uma vaga existente ou buscar qualquer paciente da base territorial.
- **Visita realizada vs. inclusão em rota**: incluir pacientes no trajeto (`Aplicar à rota` ou `+ Rota`) usa exclusivamente o roteador existente e **não** marca a visita como realizada. Somente a confirmação explícita de visita realizada atualiza `visitado = SIM` e grava a data efetiva em `ultima_visita`; visitas marcadas como **Não realizada** mantêm o paciente pendente sem alterar `ultima_visita`. Pacientes já visitados neste ciclo não voltam a ser recomendados automaticamente.

---

## 3. Exportação e continuidade sem perda de dados

O aplicativo oferece dois arquivos `.xlsx` (ambos com abas `Cronograma` nas 7 colunas padrão e `Resumo`):
1. **`visitas-completo-siga.xlsx`** *(exportação principal — `Exportar completa (.xlsx)`)*: exporta **todos os pacientes** ordenando primeiro os planejados pendentes, depois os demais não visitados e por fim os já visitados (`SIM`), preservando IDs, condições, `ordem_planejamento` pendentes, `visitado` (`SIM`/`NÃO`) e `ultima_visita` atualizados.
2. **`visitas-nao-visitados-siga.xlsx`** *(exportação com prioridade aos pendentes — `Exportar não visitados`)*: preserva **todos os registros** sem perda de histórico, mas força todos os pacientes não visitados (`visitado = NÃO`) para o topo da planilha.

Ao reimportar a planilha completa atualizada no próximo ciclo (modo padrão **Preservar histórico e mesclar**), o sistema mantém histórico de visitas concluídas, ordens pendentes e dados cadastrais sem duplicar registros nem apagar o planejamento em aberto.
