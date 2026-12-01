import { GoogleGenerativeAI } from '@google/generative-ai';
import { allQuery, getQuery, runQuery } from './database.js';

// Modelos de LLM (geração de texto) com fallback automático
const LLM_MODELS = [
  'gemini-3.5-flash',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
  'gemini-flash-latest',
  'gemini-2.5-flash'
];

// Modelos de Embedding do Gemini com fallback automático
const EMBEDDING_MODELS = [
  'gemini-embedding-001',
  'gemini-embedding-2',
  'text-embedding-004'
];

// Stopwords em Português para a busca lexical (RAG Simples)
const STOPWORDS = new Set([
  'a', 'as', 'o', 'os', 'um', 'uma', 'uns', 'umas', 'de', 'do', 'da', 'dos', 'das',
  'em', 'no', 'na', 'nos', 'nas', 'por', 'para', 'com', 'sem', 'sob', 'sobre',
  'e', 'ou', 'mas', 'que', 'qual', 'quais', 'quanto', 'quantos', 'quanta', 'quantas',
  'quem', 'onde', 'quando', 'como', 'porque', 'se', 'eh', 'e', 'sao', 'foi', 'foram',
  'esta', 'estao', 'tem', 'temos', 'tiveram', 'ha', 'existe', 'existem', 'me', 'meu',
  'minha', 'nosso', 'nossa', 'sistema', 'banco', 'dados', 'listar', 'liste', 'mostre',
  'mostrar', 'diga', 'informe', 'informar', 'traga', 'trazer', 'todos', 'todas',
  'algum', 'alguma', 'alguns', 'algumas', 'relacionado', 'relacionados', 'referente'
]);

/**
 * Remove acentos e normaliza texto para minúsculas
 */
function normalizarTexto(texto) {
  if (!texto) return '';
  return String(texto)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Extrai termos relevantes da pergunta para a busca lexical (RAG Simples)
 */
function extrairTermosBusca(pergunta) {
  const norm = normalizarTexto(pergunta);
  const tokens = norm
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length >= 2 && !STOPWORDS.has(t));
  return [...new Set(tokens)];
}

/**
 * Formata valor numérico em Reais (BRL)
 */
function formatarBRL(valor) {
  return `R$ ${Number(valor || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Constrói a base textual estruturada (chunks/documentos) a partir de todas as tabelas do SQLite
 */
export async function construirDocumentosDoBanco() {
  const documentos = [];

  // 1. PESSOAS (Fornecedores, Clientes, Faturados)
  const pessoas = await allQuery('SELECT * FROM PESSOAS ORDER BY id ASC');
  for (const p of pessoas) {
    const conteudo = [
      `[PESSOA #${p.id} | ${p.tipo} | Status: ${p.status}]`,
      `Razão Social: ${p.razaoSocial}`,
      p.nomeFantasia ? `Nome Fantasia: ${p.nomeFantasia}` : null,
      `CPF/CNPJ: ${p.cpfCnpj}`,
      p.telefone ? `Telefone: ${p.telefone}` : null,
      p.email ? `E-mail: ${p.email}` : null,
      p.endereco ? `Endereço: ${p.endereco}` : null
    ].filter(Boolean).join(' | ');

    documentos.push({
      entidade: 'PESSOA',
      idRegistro: p.id,
      titulo: `${p.razaoSocial} (${p.tipo})`,
      status: p.status,
      conteudo
    });
  }

  // 2. CLASSIFICACAO (Tipos de Despesa e Receita)
  const classificacoes = await allQuery('SELECT * FROM CLASSIFICACAO ORDER BY id ASC');
  for (const c of classificacoes) {
    const conteudo = `[CLASSIFICAÇÃO #${c.id} | ${c.tipo} | Status: ${c.status}] Categoria/Descrição: ${c.descricao}`;
    documentos.push({
      entidade: 'CLASSIFICACAO',
      idRegistro: c.id,
      titulo: `${c.descricao} (${c.tipo})`,
      status: c.status,
      conteudo
    });
  }

  // 3. MOVIMENTOCONTAS + PARCELACONTAS + CLASSIFICAÇÕES VINCULADAS
  const movimentos = await allQuery(`
    SELECT 
      m.*,
      forn.razaoSocial as fornecedorNome,
      forn.nomeFantasia as fornecedorFantasia,
      forn.cpfCnpj as fornecedorCpfCnpj,
      fat.razaoSocial as faturadoNome,
      fat.cpfCnpj as faturadoCpfCnpj,
      (SELECT GROUP_CONCAT(c.descricao, ', ')
       FROM MOVIMENTO_CLASSIFICACOES mc
       JOIN CLASSIFICACAO c ON c.id = mc.idClassificacao
       WHERE mc.idMovimento = m.id) as classificacoesNomes
    FROM MOVIMENTOCONTAS m
    LEFT JOIN PESSOAS forn ON forn.id = m.idPessoaFornecedor
    LEFT JOIN PESSOAS fat ON fat.id = m.idPessoaFaturado
    ORDER BY m.id ASC
  `);

  for (const m of movimentos) {
    const parcelas = await allQuery(
      'SELECT * FROM PARCELACONTAS WHERE idMovimento = ? ORDER BY numeroParcela ASC',
      [m.id]
    );

    const parcelasTexto = parcelas.length > 0
      ? parcelas.map(p => `Parcela ${p.numeroParcela} (ID Único: ${p.identificacao}, Venc: ${p.dataVencimento}, Valor: ${formatarBRL(p.valor)}, Status: ${p.status})`).join('; ')
      : 'Sem parcelas detalhadas';

    const tipoLabel = m.tipo === 'APAGAR' ? 'CONTA A PAGAR (DESPESA)' : 'CONTA A RECEBER (RECEITA)';

    const conteudo = [
      `[MOVIMENTO #${m.id} | ${tipoLabel} | Status: ${m.status}]`,
      `Documento/Nota Fiscal: ${m.numeroDocumento || 'N/A'}`,
      `Fornecedor/Origem: ${m.fornecedorNome || 'Não informado'}${m.fornecedorCpfCnpj ? ` (${m.fornecedorCpfCnpj})` : ''}`,
      m.faturadoNome ? `Faturado/Destinatário: ${m.faturadoNome}${m.faturadoCpfCnpj ? ` (${m.faturadoCpfCnpj})` : ''}` : null,
      `Classificação: ${m.classificacoesNomes || 'Não classificada'}`,
      `Valor Total: ${formatarBRL(m.valorTotal)}`,
      `Data de Emissão: ${m.dataEmissao || '-'}`,
      `Data de Vencimento: ${m.dataVencimento || '-'}`,
      m.observacao ? `Descrição/Itens: ${m.observacao}` : null,
      `Parcelas (${parcelas.length}): ${parcelasTexto}`
    ].filter(Boolean).join(' | ');

    documentos.push({
      entidade: 'MOVIMENTO',
      idRegistro: m.id,
      titulo: `${m.numeroDocumento || `Movimento #${m.id}`} - ${m.fornecedorNome || tipoLabel} (${formatarBRL(m.valorTotal)})`,
      status: m.status,
      conteudo
    });
  }

  return documentos;
}

/**
 * Monta um resumo estatístico consolidado do Banco de Dados
 */
export async function obterResumoConsolidado() {
  const pessoasAtivas = await getQuery(`SELECT COUNT(*) as c FROM PESSOAS WHERE status = 'ATIVO'`);
  const pessoasInativas = await getQuery(`SELECT COUNT(*) as c FROM PESSOAS WHERE status = 'INATIVO'`);
  const classifAtivas = await getQuery(`SELECT COUNT(*) as c FROM CLASSIFICACAO WHERE status = 'ATIVO'`);
  const pagar = await getQuery(`SELECT COUNT(*) as c, COALESCE(SUM(valorTotal), 0) as total FROM MOVIMENTOCONTAS WHERE tipo = 'APAGAR' AND status = 'ATIVO'`);
  const receber = await getQuery(`SELECT COUNT(*) as c, COALESCE(SUM(valorTotal), 0) as total FROM MOVIMENTOCONTAS WHERE tipo = 'RECEBER' AND status = 'ATIVO'`);
  const parcelasAtivas = await getQuery(`SELECT COUNT(*) as c FROM PARCELACONTAS WHERE status = 'ATIVO'`);

  const porCategoria = await allQuery(`
    SELECT c.tipo, c.descricao, COUNT(m.id) as qtd, COALESCE(SUM(m.valorTotal), 0) as total
    FROM MOVIMENTOCONTAS m
    JOIN MOVIMENTO_CLASSIFICACOES mc ON mc.idMovimento = m.id
    JOIN CLASSIFICACAO c ON c.id = mc.idClassificacao
    WHERE m.status = 'ATIVO'
    GROUP BY c.id
    ORDER BY total DESC
  `);

  const categoriasLinhas = porCategoria.length > 0
    ? porCategoria.map(r => `  - ${r.descricao} (${r.tipo}): ${r.qtd} lançamento(s), Total ${formatarBRL(r.total)}`).join('\n')
    : '  - Nenhum lançamento classificado ainda.';

  return [
    `RESUMO CONSOLIDADO DO BANCO DE DADOS:`,
    `- Pessoas Cadastradas: ${pessoasAtivas.c} ativa(s), ${pessoasInativas.c} inativa(s)`,
    `- Classificações Ativas: ${classifAtivas.c}`,
    `- Contas a Pagar (Ativas): ${pagar.c} movimento(s) | Total: ${formatarBRL(pagar.total)}`,
    `- Contas a Receber (Ativas): ${receber.c} movimento(s) | Total: ${formatarBRL(receber.total)}`,
    `- Saldo Líquido (Receber - Pagar): ${formatarBRL((receber.total || 0) - (pagar.total || 0))}`,
    `- Parcelas Ativas Registradas: ${parcelasAtivas.c}`,
    `- Totais por Classificação:\n${categoriasLinhas}`
  ].join('\n');
}

/**
 * Gera vetor de embedding usando a API do Gemini com fallback entre modelos
 */
async function gerarEmbedding(genAI, texto, modeloPreferido = null) {
  const modelos = modeloPreferido
    ? [modeloPreferido, ...EMBEDDING_MODELS.filter(m => m !== modeloPreferido)]
    : EMBEDDING_MODELS;

  let ultimoErro = null;
  for (const modelName of modelos) {
    try {
      const model = genAI.getGenerativeModel({ model: modelName });
      const result = await model.embedContent(texto);
      const values = result?.embedding?.values;
      if (Array.isArray(values) && values.length > 0) {
        return { vetor: values, modelo: modelName };
      }
    } catch (err) {
      console.warn(`Aviso embedding (${modelName}):`, err.message);
      ultimoErro = err;
    }
  }
  throw ultimoErro || new Error('Não foi possível gerar embedding com os modelos Gemini disponíveis.');
}

/**
 * Calcula a Similaridade de Cosseno entre dois vetores numéricos
 */
export function similaridadeCosseno(vecA, vecB) {
  if (!vecA || !vecB || vecA.length !== vecB.length || vecA.length === 0) return 0;
  let dotProduct = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return dotProduct / denom;
}

/**
 * Chama o LLM Gemini com fallback automático de modelos
 */
async function gerarRespostaLLM(genAI, prompt) {
  let ultimoErro = null;
  for (const modelName of LLM_MODELS) {
    try {
      const model = genAI.getGenerativeModel({ model: modelName });
      const result = await model.generateContent(prompt);
      const text = result.response.text().trim();
      if (text) {
        return { resposta: text, modelo: modelName };
      }
    } catch (err) {
      console.warn(`Aviso LLM RAG (${modelName}):`, err.message);
      ultimoErro = err;
    }
  }
  throw ultimoErro || new Error('Não foi possível gerar resposta com os modelos Gemini disponíveis.');
}

/**
 * Sincroniza a tabela RAG_EMBEDDINGS no SQLite com os registros atuais do banco.
 * Apenas gera novos vetores quando o registro é novo ou teve o conteúdo alterado.
 */
export async function sincronizarEmbeddings(apiKey, forcarReindexacao = false) {
  const genAI = new GoogleGenerativeAI(apiKey);
  const documentos = await construirDocumentosDoBanco();

  if (forcarReindexacao) {
    await runQuery('DELETE FROM RAG_EMBEDDINGS');
  }

  const existentes = await allQuery('SELECT * FROM RAG_EMBEDDINGS');
  const mapaExistentes = new Map(existentes.map(e => [`${e.entidade}:${e.idRegistro}`, e]));

  let modeloAtivo = null;
  let geradosAgora = 0;
  let reutilizados = 0;

  const chavesAtuais = new Set();

  for (const doc of documentos) {
    const chave = `${doc.entidade}:${doc.idRegistro}`;
    chavesAtuais.add(chave);

    const regExistente = mapaExistentes.get(chave);
    const precisaGerar = !regExistente || regExistente.conteudo !== doc.conteudo;

    if (!precisaGerar) {
      modeloAtivo = modeloAtivo || regExistente.modelo;
      reutilizados++;
      continue;
    }

    const { vetor, modelo } = await gerarEmbedding(genAI, doc.conteudo, modeloAtivo);
    modeloAtivo = modelo;

    await runQuery(
      `INSERT INTO RAG_EMBEDDINGS (entidade, idRegistro, conteudo, vetorJson, modelo, updatedAt)
       VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(entidade, idRegistro) DO UPDATE SET
         conteudo = excluded.conteudo,
         vetorJson = excluded.vetorJson,
         modelo = excluded.modelo,
         updatedAt = CURRENT_TIMESTAMP`,
      [doc.entidade, doc.idRegistro, doc.conteudo, JSON.stringify(vetor), modelo]
    );
    geradosAgora++;
  }

  // Remove embeddings órfãos (caso algum registro tenha sumido)
  for (const reg of existentes) {
    const chave = `${reg.entidade}:${reg.idRegistro}`;
    if (!chavesAtuais.has(chave)) {
      await runQuery('DELETE FROM RAG_EMBEDDINGS WHERE id = ?', [reg.id]);
    }
  }

  const totalFinal = await getQuery('SELECT COUNT(*) as total FROM RAG_EMBEDDINGS');
  return {
    totalDocumentos: documentos.length,
    totalVetores: totalFinal?.total || 0,
    geradosAgora,
    reutilizados,
    modeloEmbedding: modeloAtivo || EMBEDDING_MODELS[0]
  };
}

/**
 * Retorna estatísticas atuais da base de embeddings (sem precisar de API key)
 */
export async function obterStatusRag() {
  const documentos = await construirDocumentosDoBanco();
  const vetores = await getQuery('SELECT COUNT(*) as total, MAX(modelo) as modelo, MAX(updatedAt) as ultimaAtualizacao FROM RAG_EMBEDDINGS');
  return {
    totalDocumentosBanco: documentos.length,
    totalEmbeddingsSalvos: vetores?.total || 0,
    modeloEmbedding: vetores?.modelo || null,
    ultimaAtualizacao: vetores?.ultimaAtualizacao || null
  };
}

/* ==========================================================================
   1. RAG SIMPLES (25%) - Busca Lexical / Palavras-Chave + LLM
   ========================================================================== */
export async function executarRagSimples(pergunta, apiKey) {
  const inicio = Date.now();
  const genAI = new GoogleGenerativeAI(apiKey);

  // Etapa 1: Extração de termos-chave e recuperação lexical direta no banco
  const termos = extrairTermosBusca(pergunta);
  const documentos = await construirDocumentosDoBanco();
  const resumo = await obterResumoConsolidado();

  const pontuados = documentos.map(doc => {
    const textoNorm = normalizarTexto(doc.conteudo);
    const matches = [];
    let score = 0;

    for (const termo of termos) {
      if (textoNorm.includes(termo)) {
        matches.push(termo);
        // Peso maior para movimentos financeiros
        score += doc.entidade === 'MOVIMENTO' ? 2 : 1;
      }
    }

    return {
      ...doc,
      matches,
      score
    };
  });

  // Seleciona os documentos com correspondência lexical ordenados por score
  const encontrados = pontuados
    .filter(d => d.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);

  // Se nenhum termo exato bateu, registra isso explicitamente (característica clássica do RAG Simples!)
  const contextoDocumentos = encontrados.length > 0
    ? encontrados.map((d, i) => `${i + 1}. [Match termos: ${d.matches.join(', ')}] ${d.conteudo}`).join('\n')
    : 'NENHUM REGISTRO ESPECÍFICO COM CORRESPONDÊNCIA EXATA DE PALAVRAS-CHAVE FOI ENCONTRADO NA BUSCA LEXICAL.';

  // Etapa 2: Geração Aumentada (Augmented Generation) com o LLM
  const prompt = `
Você é um Agente Inteligente Financeiro operando no modo **RAG SIMPLES (Busca Lexical por Palavras-Chave)** sobre o banco de dados de um Sistema Administrativo-Financeiro.

PERGUNTA DO USUÁRIO:
"${pergunta}"

TERMOS EXTRAÍDOS NA BUSCA LEXICAL:
${termos.length > 0 ? termos.join(', ') : '(nenhum termo específico extraído)'}

${resumo}

REGISTROS RECUPERADOS PELA BUSCA SIMPLES (PALAVRAS-CHAVE):
${contextoDocumentos}

INSTRUÇÕES:
1. Responda de forma clara, objetiva, profissional e bem estruturada em português (BR).
2. Baseie-se ESTRITAMENTE nos dados fornecidos acima (resumo consolidado e registros recuperados). Nunca invente dados.
3. Cite valores formatados em R$, datas, números de documentos, IDs e nomes das entidades quando aplicável.
4. Se a busca por palavras-chave não encontrou correspondência exata nos registros específicos, explique isso de forma transparente e utilize o resumo consolidado se ajudar, sugerindo também o uso da Busca Semântica (RAG Embeddings) caso o usuário tenha usado sinônimos.
`;

  const { resposta, modelo } = await gerarRespostaLLM(genAI, prompt);

  return {
    tipo: 'SIMPLES',
    tituloMetodo: 'RAG Simples (Busca Lexical / Palavras-Chave)',
    pergunta,
    termosBuscados: termos,
    totalBaseAnalisada: documentos.length,
    documentosRecuperados: encontrados.map(d => ({
      entidade: d.entidade,
      idRegistro: d.idRegistro,
      titulo: d.titulo,
      matches: d.matches,
      scoreLexical: d.score,
      conteudo: d.conteudo
    })),
    respostaLLM: resposta,
    modeloLLM: modelo,
    tempoMs: Date.now() - inicio
  };
}

/* ==========================================================================
   2. RAG EMBEDDINGS (35%) - Busca Semântica Vetorial (Cosseno) + LLM
   ========================================================================== */
export async function executarRagEmbeddings(pergunta, apiKey, topK = 6) {
  const inicio = Date.now();
  const genAI = new GoogleGenerativeAI(apiKey);

  // Etapa 1: Garante que todos os registros do banco estejam vetorizados no SQLite
  const syncInfo = await sincronizarEmbeddings(apiKey, false);

  // Etapa 2: Gera o vetor de embedding para a pergunta do usuário usando o mesmo modelo
  const { vetor: vetorPergunta, modelo: modeloUsado } = await gerarEmbedding(
    genAI,
    pergunta,
    syncInfo.modeloEmbedding
  );

  // Etapa 3: Carrega vetores do banco e calcula Similaridade de Cosseno
  const registrosVetoriais = await allQuery('SELECT * FROM RAG_EMBEDDINGS');
  const documentosAtuais = await construirDocumentosDoBanco();
  const mapaTitulos = new Map(documentosAtuais.map(d => [`${d.entidade}:${d.idRegistro}`, d.titulo]));

  const ranqueados = registrosVetoriais
    .map(reg => {
      let vetorDoc = [];
      try {
        vetorDoc = JSON.parse(reg.vetorJson);
      } catch {
        vetorDoc = [];
      }
      const similaridade = similaridadeCosseno(vetorPergunta, vetorDoc);
      return {
        entidade: reg.entidade,
        idRegistro: reg.idRegistro,
        titulo: mapaTitulos.get(`${reg.entidade}:${reg.idRegistro}`) || `${reg.entidade} #${reg.idRegistro}`,
        conteudo: reg.conteudo,
        similaridade,
        similaridadePercentual: Number((similaridade * 100).toFixed(2))
      };
    })
    .sort((a, b) => b.similaridade - a.similaridade)
    .slice(0, topK);

  const resumo = await obterResumoConsolidado();

  const contextoSemantico = ranqueados.length > 0
    ? ranqueados
        .map((d, i) => `${i + 1}. [Similaridade Semântica: ${d.similaridadePercentual}%] ${d.conteudo}`)
        .join('\n')
    : 'Nenhum documento vetorizado disponível.';

  // Etapa 4: Geração Aumentada (Augmented Generation) com o LLM
  const prompt = `
Você é um Agente Inteligente Financeiro operando no modo **RAG EMBEDDINGS (Busca Semântica Vetorial por Similaridade de Cosseno)** sobre o banco de dados de um Sistema Administrativo-Financeiro.

PERGUNTA DO USUÁRIO:
"${pergunta}"

${resumo}

REGISTROS MAIS RELEVANTES RECUPERADOS POR BUSCA SEMÂNTICA (TOP-${ranqueados.length} VIA EMBEDDINGS):
${contextoSemantico}

INSTRUÇÕES:
1. Responda de forma elaborada, analítica, clara e bem estruturada em português (BR).
2. Utilize os registros recuperados semanticamente acima e o resumo consolidado como fonte única de verdade. Nunca invente valores ou registros.
3. Destaque explicitamente os lançamentos, fornecedores, faturados, parcelas, datas de vencimento, classificações e valores em R$ que respondem à intenção semântica da pergunta do usuário.
4. Quando houver conexão semântica (por exemplo, o usuário perguntou sobre "combustível/trator" e o banco possui "FILTRO DE OLEO DIESEL / CORREIA INDUSTRIAL" em "MANUTENÇÃO E OPERAÇÃO"), explique brevemente como os registros recuperados respondem à pergunta.
`;

  const { resposta, modelo } = await gerarRespostaLLM(genAI, prompt);

  return {
    tipo: 'EMBEDDINGS',
    tituloMetodo: 'RAG Embeddings (Busca Semântica Vetorial)',
    pergunta,
    modeloEmbedding: modeloUsado,
    dimensoesVetor: vetorPergunta.length,
    totalVetoresBase: registrosVetoriais.length,
    vetoresGeradosAgora: syncInfo.geradosAgora,
    documentosRecuperados: ranqueados,
    respostaLLM: resposta,
    modeloLLM: modelo,
    tempoMs: Date.now() - inicio
  };
}
