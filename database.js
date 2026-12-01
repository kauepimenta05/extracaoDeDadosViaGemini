import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dbPath = path.join(__dirname, 'financeiro.sqlite');

let db;
try {
  db = new DatabaseSync(dbPath);
  console.log('✅ Banco de dados SQLite nativo (node:sqlite) conectado em:', dbPath);
} catch (err) {
  console.error('❌ Erro ao conectar ao SQLite nativo:', err);
  // Fallback em memória se houver restrição de permissão de escrita
  db = new DatabaseSync(':memory:');
}

// Helpers compatíveis com a API existente
export async function runQuery(sql, params = []) {
  try {
    const trimmed = sql.trim();
    if (trimmed.startsWith('CREATE') || trimmed.startsWith('PRAGMA') || trimmed.startsWith('DROP')) {
      db.exec(sql);
      return { id: 0, changes: 0 };
    }
    const stmt = db.prepare(sql);
    const info = stmt.run(...params);
    return { id: Number(info.lastInsertRowid), changes: info.changes };
  } catch (err) {
    throw err;
  }
}

export async function getQuery(sql, params = []) {
  try {
    const stmt = db.prepare(sql);
    const row = stmt.get(...params);
    return row || null;
  } catch (err) {
    throw err;
  }
}

export async function allQuery(sql, params = []) {
  try {
    const stmt = db.prepare(sql);
    const rows = stmt.all(...params);
    return rows || [];
  } catch (err) {
    throw err;
  }
}

// Inicialização das tabelas e seeds
export async function initDatabase() {
  await runQuery('PRAGMA foreign_keys = ON;');

  // 1. Tabela PESSOAS (Fornecedores, Clientes, Faturados)
  await runQuery(`
    CREATE TABLE IF NOT EXISTS PESSOAS (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tipo TEXT NOT NULL,
      razaoSocial TEXT NOT NULL,
      nomeFantasia TEXT,
      cpfCnpj TEXT NOT NULL,
      telefone TEXT,
      email TEXT,
      endereco TEXT,
      status TEXT NOT NULL DEFAULT 'ATIVO',
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await runQuery(`CREATE INDEX IF NOT EXISTS idx_pessoas_cpfCnpj ON PESSOAS (cpfCnpj);`);
  await runQuery(`CREATE INDEX IF NOT EXISTS idx_pessoas_status ON PESSOAS (status);`);

  // 2. Tabela CLASSIFICACAO (Tipos de Despesa e Receita)
  await runQuery(`
    CREATE TABLE IF NOT EXISTS CLASSIFICACAO (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tipo TEXT NOT NULL,
      descricao TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ATIVO',
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await runQuery(`CREATE INDEX IF NOT EXISTS idx_classificacao_tipo ON CLASSIFICACAO (tipo);`);
  await runQuery(`CREATE INDEX IF NOT EXISTS idx_classificacao_status ON CLASSIFICACAO (status);`);

  // 3. Tabela MOVIMENTOCONTAS (Contas a Pagar e Contas a Receber)
  await runQuery(`
    CREATE TABLE IF NOT EXISTS MOVIMENTOCONTAS (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tipo TEXT NOT NULL,
      idPessoaFornecedor INTEGER,
      idPessoaFaturado INTEGER,
      numeroDocumento TEXT,
      dataEmissao TEXT,
      dataVencimento TEXT,
      valorTotal REAL NOT NULL DEFAULT 0.0,
      observacao TEXT,
      status TEXT NOT NULL DEFAULT 'ATIVO',
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (idPessoaFornecedor) REFERENCES PESSOAS (id),
      FOREIGN KEY (idPessoaFaturado) REFERENCES PESSOAS (id)
    );
  `);

  // 4. Tabela MOVIMENTO_CLASSIFICACOES
  await runQuery(`
    CREATE TABLE IF NOT EXISTS MOVIMENTO_CLASSIFICACOES (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      idMovimento INTEGER NOT NULL,
      idClassificacao INTEGER NOT NULL,
      valor REAL DEFAULT 0.0,
      FOREIGN KEY (idMovimento) REFERENCES MOVIMENTOCONTAS (id) ON DELETE CASCADE,
      FOREIGN KEY (idClassificacao) REFERENCES CLASSIFICACAO (id)
    );
  `);

  // 5. Tabela PARCELACONTAS
  await runQuery(`
    CREATE TABLE IF NOT EXISTS PARCELACONTAS (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      idMovimento INTEGER NOT NULL,
      numeroParcela INTEGER NOT NULL DEFAULT 1,
      identificacao TEXT NOT NULL UNIQUE,
      dataVencimento TEXT NOT NULL,
      valor REAL NOT NULL DEFAULT 0.0,
      status TEXT NOT NULL DEFAULT 'ATIVO',
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (idMovimento) REFERENCES MOVIMENTOCONTAS (id) ON DELETE CASCADE
    );
  `);

  // 6. Tabela RAG_EMBEDDINGS (3ª Etapa N3 - Armazenamento de Vetores Semânticos)
  await runQuery(`
    CREATE TABLE IF NOT EXISTS RAG_EMBEDDINGS (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entidade TEXT NOT NULL,
      idRegistro INTEGER NOT NULL,
      conteudo TEXT NOT NULL,
      vetorJson TEXT NOT NULL,
      modelo TEXT NOT NULL,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(entidade, idRegistro)
    );
  `);

  await runQuery(`CREATE INDEX IF NOT EXISTS idx_rag_entidade ON RAG_EMBEDDINGS (entidade, idRegistro);`);

  // Seeds iniciais de Classificação
  const countClassif = await getQuery('SELECT COUNT(*) as total FROM CLASSIFICACAO');
  if (!countClassif || countClassif.total === 0) {
    const despesasOficiais = [
      'INSUMOS AGRÍCOLAS',
      'MANUTENÇÃO E OPERAÇÃO',
      'RECURSOS HUMANOS',
      'SERVIÇOS OPERACIONAIS',
      'INFRAESTRUTURA E UTILIDADES',
      'ADMINISTRATIVAS',
      'SEGUROS E PROTEÇÃO',
      'IMPOSTOS E TAXAS',
      'INVESTIMENTOS'
    ];

    for (const d of despesasOficiais) {
      await runQuery('INSERT INTO CLASSIFICACAO (tipo, descricao, status) VALUES (?, ?, ?)', [
        'DESPESA',
        d,
        'ATIVO'
      ]);
    }

    const receitasOficiais = [
      'VENDA DE GRÃOS (SOJA / MILHO)',
      'PRESTAÇÃO DE SERVIÇOS AGRÍCOLAS',
      'ARRENDAMENTO RECEBIDO',
      'OUTRAS RECEITAS OPERACIONAIS'
    ];

    for (const r of receitasOficiais) {
      await runQuery('INSERT INTO CLASSIFICACAO (tipo, descricao, status) VALUES (?, ?, ?)', [
        'RECEITA',
        r,
        'ATIVO'
      ]);
    }
    console.log('🌱 Seeds de Classificações oficiais inseridos com sucesso!');
  }

  // Seed inicial opcional de Pessoas
  const countPessoas = await getQuery('SELECT COUNT(*) as total FROM PESSOAS');
  if (!countPessoas || countPessoas.total === 0) {
    await runQuery(`
      INSERT INTO PESSOAS (tipo, razaoSocial, nomeFantasia, cpfCnpj, telefone, email, endereco, status)
      VALUES 
      ('FATURADO', 'BELTRANO DA SILVA', 'BELTRANO', '999.999.999-99', '(64) 99999-1111', 'beltrano@fazenda.com.br', 'Fazenda Modelo, KM 15 - Rio Verde/GO', 'ATIVO'),
      ('CLIENTE-FORNECEDOR', 'AGROPECUARIA BOM JESUS LTDA', 'BOM JESUS', '00.123.456/0001-78', '(64) 3621-0000', 'contato@bomjesus.com.br', 'Av. Presidente Vargas, 100 - Rio Verde/GO', 'ATIVO'),
      ('CLIENTE-FORNECEDOR', 'IGUAÇU MAQUINAS LTDA', 'IGUAÇU MAQUINAS', '11.111.111/0001-00', '(64) 3622-5500', 'pecas@iguacumaquinas.com.br', 'BR-060, KM 382 - Rio Verde/GO', 'ATIVO'),
      ('CLIENTE', 'COOPERATIVA AGROINDUSTRIAL DO SUDOESTE', 'COMIGO', '22.333.444/0001-55', '(64) 3611-1500', 'compras@cooperativa.com.br', 'Anel Viário, 500 - Rio Verde/GO', 'ATIVO');
    `);
    console.log('🌱 Seeds de Pessoas de exemplo inseridos com sucesso!');
  }

  // Seed inicial de Movimentos de exemplo (garante base rica para demonstração do RAG Simples e Semântico)
  const countMov = await getQuery('SELECT COUNT(*) as total FROM MOVIMENTOCONTAS');
  if (!countMov || countMov.total === 0) {
    const fat = await getQuery(`SELECT id FROM PESSOAS WHERE tipo = 'FATURADO' LIMIT 1`);
    const fornBomJesus = await getQuery(`SELECT id FROM PESSOAS WHERE razaoSocial LIKE '%BOM JESUS%' LIMIT 1`);
    const fornIguacu = await getQuery(`SELECT id FROM PESSOAS WHERE razaoSocial LIKE '%IGUA%' LIMIT 1`);
    const cliCoop = await getQuery(`SELECT id FROM PESSOAS WHERE tipo = 'CLIENTE' LIMIT 1`);

    const classManut = await getQuery(`SELECT id FROM CLASSIFICACAO WHERE descricao = 'MANUTENÇÃO E OPERAÇÃO' LIMIT 1`);
    const classInsumo = await getQuery(`SELECT id FROM CLASSIFICACAO WHERE descricao = 'INSUMOS AGRÍCOLAS' LIMIT 1`);
    const classInfra = await getQuery(`SELECT id FROM CLASSIFICACAO WHERE descricao = 'INFRAESTRUTURA E UTILIDADES' LIMIT 1`);
    const classVenda = await getQuery(`SELECT id FROM CLASSIFICACAO WHERE descricao LIKE '%VENDA DE GR%' LIMIT 1`);

    if (fat && fornIguacu && classManut) {
      const m1 = await runQuery(
        `INSERT INTO MOVIMENTOCONTAS (tipo, idPessoaFornecedor, idPessoaFaturado, numeroDocumento, dataEmissao, dataVencimento, valorTotal, observacao, status)
         VALUES ('APAGAR', ?, ?, 'NF-000987654', '2026-10-27', '2026-11-27', 4850.00, 'Itens da NF: FILTRO DE OLEO DIESEL; OLEO MOTOR 15W40; CORREIA INDUSTRIAL PARA TRATOR', 'ATIVO')`,
        [fornIguacu.id, fat.id]
      );
      await runQuery(`INSERT INTO MOVIMENTO_CLASSIFICACOES (idMovimento, idClassificacao, valor) VALUES (?, ?, 4850.00)`, [m1.id, classManut.id]);
      await runQuery(`INSERT INTO PARCELACONTAS (idMovimento, numeroParcela, identificacao, dataVencimento, valor, status) VALUES (?, 1, 'NF-000987654-P1-SEED', '2026-11-27', 2425.00, 'ATIVO')`, [m1.id]);
      await runQuery(`INSERT INTO PARCELACONTAS (idMovimento, numeroParcela, identificacao, dataVencimento, valor, status) VALUES (?, 2, 'NF-000987654-P2-SEED', '2026-12-27', 2425.00, 'ATIVO')`, [m1.id]);
    }

    if (fat && fornBomJesus && classInsumo) {
      const m2 = await runQuery(
        `INSERT INTO MOVIMENTOCONTAS (tipo, idPessoaFornecedor, idPessoaFaturado, numeroDocumento, dataEmissao, dataVencimento, valorTotal, observacao, status)
         VALUES ('APAGAR', ?, ?, 'NF-000451200', '2026-11-05', '2026-12-10', 18600.00, 'Itens da NF: SEMENTE DE SOJA CERTIFICADA 50 SACOS; FERTILIZANTE NPK 04-14-08; HERBICIDA GLIFOSATO', 'ATIVO')`,
        [fornBomJesus.id, fat.id]
      );
      await runQuery(`INSERT INTO MOVIMENTO_CLASSIFICACOES (idMovimento, idClassificacao, valor) VALUES (?, ?, 18600.00)`, [m2.id, classInsumo.id]);
      await runQuery(`INSERT INTO PARCELACONTAS (idMovimento, numeroParcela, identificacao, dataVencimento, valor, status) VALUES (?, 1, 'NF-000451200-P1-SEED', '2026-12-10', 18600.00, 'ATIVO')`, [m2.id]);
    }

    if (fat && fornBomJesus && classInfra) {
      const m3 = await runQuery(
        `INSERT INTO MOVIMENTOCONTAS (tipo, idPessoaFornecedor, idPessoaFaturado, numeroDocumento, dataEmissao, dataVencimento, valorTotal, observacao, status)
         VALUES ('APAGAR', ?, ?, 'NF-000778910', '2026-11-12', '2026-12-05', 3290.50, 'Itens da NF: TUBO PVC IRRIGACAO 100MM; CONEXOES HIDRAULICAS; REGISTRO DE GAVETA BRONZE', 'ATIVO')`,
        [fornBomJesus.id, fat.id]
      );
      await runQuery(`INSERT INTO MOVIMENTO_CLASSIFICACOES (idMovimento, idClassificacao, valor) VALUES (?, ?, 3290.50)`, [m3.id, classInfra.id]);
      await runQuery(`INSERT INTO PARCELACONTAS (idMovimento, numeroParcela, identificacao, dataVencimento, valor, status) VALUES (?, 1, 'NF-000778910-P1-SEED', '2026-12-05', 3290.50, 'ATIVO')`, [m3.id]);
    }

    if (cliCoop && fat && classVenda) {
      const m4 = await runQuery(
        `INSERT INTO MOVIMENTOCONTAS (tipo, idPessoaFornecedor, idPessoaFaturado, numeroDocumento, dataEmissao, dataVencimento, valorTotal, observacao, status)
         VALUES ('RECEBER', ?, ?, 'REC-2026-001', '2026-11-18', '2026-12-15', 45000.00, 'Recebimento referente à entrega de 300 sacas de soja safra 2026', 'ATIVO')`,
        [cliCoop.id, fat.id]
      );
      await runQuery(`INSERT INTO MOVIMENTO_CLASSIFICACOES (idMovimento, idClassificacao, valor) VALUES (?, ?, 45000.00)`, [m4.id, classVenda.id]);
      await runQuery(`INSERT INTO PARCELACONTAS (idMovimento, numeroParcela, identificacao, dataVencimento, valor, status) VALUES (?, 1, 'REC-2026-001-P1-SEED', '2026-12-15', 45000.00, 'ATIVO')`, [m4.id]);
    }

    console.log('🌱 Seeds de Movimentos e Parcelas de exemplo inseridos para consultas RAG!');
  }
}

export default db;
