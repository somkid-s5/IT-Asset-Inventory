const { Client } = require('pg');

const migrationLossTables = [
  'KnowledgeArticle',
  'Client',
  'Ticket',
  'TicketComment',
];
const legacyTicketingAuditActions = [
  'CREATE_TICKET',
  'UPDATE_TICKET',
  'CLOSE_TICKET',
  'CREATE_COMMENT',
  'CREATE_CLIENT',
  'UPDATE_CLIENT',
  'DELETE_CLIENT',
];

function assertNoUnsafeMigrationData(counts) {
  const retainedRows = Object.entries(counts ?? {}).filter(
    ([, count]) => Number(count) > 0,
  );
  if (retainedRows.length > 0) {
    const summary = retainedRows
      .map(([name, count]) => `${name}=${Number(count)}`)
      .join(', ');
    throw new Error(
      `Migration blocked before schema changes: legacy data would be removed by this release (${summary}). ` +
        'Archive or migrate these records before upgrading. No migration has run.',
    );
  }
  return [];
}

async function inspectUnsafeMigrationData(client) {
  const counts = {
    KnowledgeArticle: 0,
    Client: 0,
    Ticket: 0,
    TicketComment: 0,
    legacyTicketAuditLogs: 0,
  };
  const { rows: presentTables } = await client.query(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name = ANY($1::text[])`,
    [migrationLossTables],
  );
  const present = new Set(presentTables.map((row) => row.table_name));

  for (const table of migrationLossTables) {
    if (!present.has(table)) continue;
    const { rows } = await client.query(
      `SELECT COUNT(*)::integer AS count FROM public."${table}"`,
    );
    counts[table] = rows[0].count;
  }

  const { rows: auditTables } = await client.query(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = 'AuditLog'`,
  );
  if (auditTables.length > 0) {
    const { rows } = await client.query(
      `SELECT COUNT(*)::integer AS count
       FROM public."AuditLog"
       WHERE "action"::text = ANY($1::text[])`,
      [legacyTicketingAuditActions],
    );
    counts.legacyTicketAuditLogs = rows[0].count;
  }

  return counts;
}

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required for migration preflight.');
  }

  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 5000,
    query_timeout: 5000,
  });
  let connected = false;
  try {
    await client.connect();
    connected = true;
    const counts = await inspectUnsafeMigrationData(client);
    assertNoUnsafeMigrationData(counts);
    console.log(
      'Migration preflight passed: no KnowledgeArticle, Client, Ticket, TicketComment, or ticket audit records exist.',
    );
  } finally {
    if (connected) await client.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Migration preflight failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  assertNoUnsafeMigrationData,
  inspectUnsafeMigrationData,
};
