PROJETO ADMINISTRATIVO-FINANCEIRO - AVALIAÇÕES N2 E N3
==================================================

- Link Hospedagem:
https://extracao-nota-fiscal.onrender.com
(Ou acesse localmente em: http://localhost:3000)

- Login:
coordenador

- Senha:
admin123

- Key (LLM):
[Chave enviada diretamente no anexo do Google Classroom por segurança]

- Código Última Atualização no GitHub:
(Atualizado automaticamente na tela principal do sistema)

==================================================
DESCRIÇÃO DAS ETAPAS IMPLEMENTADAS:
==================================================
1ª ETAPA:
- Upload e extração de dados fiscais (NF-e, DANFE, NFS-e) via PDF utilizando Google Gemini.
- Extração de Fornecedor (Razão Social, Nome Fantasia, CNPJ), Faturado (Nome Completo, CPF),
  Número da Nota, Data de Emissão, Vencimento, Valor Total, Produtos e Parcelas.
- Classificação automática da DESPESA interpretada pela IA nas categorias oficiais da N2.

2ª ETAPA:
- Banco de dados relacional SQLite integrado com as tabelas:
  PESSOAS, CLASSIFICACAO, MOVIMENTOCONTAS, MOVIMENTO_CLASSIFICACOES e PARCELACONTAS.
- Consulta prévia no Banco de Dados informando se FORNECEDOR, FATURADO e DESPESA existem ou não.
- Lançamento automático gerando os cadastros faltantes e o movimento no Contas a Pagar
  com identificação ÚNICA de parcelas.
- CRUDs completos com inativação lógica (status = INATIVO), reativação e busca por múltiplos campos.
- Tabelas de registros inicialmente vazias com carregamento sob demanda via busca ou botão 'Todos' (status = ATIVO).

3ª ETAPA (AVALIAÇÃO N3 - CONSULTA COM RAG):
- Tela "Consulta com RAG (3ª Etapa)" para perguntas em linguagem natural sobre o Banco de Dados.
- RAG SIMPLES (25%): Busca lexical por palavras-chave nos registros do SQLite + resumo consolidado + resposta elaborada pelo LLM Gemini.
- RAG EMBEDDINGS (35%): Vetorização semântica dos registros do banco na tabela RAG_EMBEDDINGS usando Gemini Embeddings, busca vetorial por Similaridade de Cosseno (Top-K) + resposta elaborada pelo LLM Gemini.
- Modo Comparar Ambos: executa RAG Simples e RAG Embeddings lado a lado para evidenciar os resultados (ideal para prints e avaliação).
