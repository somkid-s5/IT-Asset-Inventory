const crypto = require('node:crypto');
const { Client } = require('pg');

const keyHex = process.env.CREDENTIAL_ENCRYPTION_KEY;
if (!/^[0-9a-f]{64}$/i.test(keyHex ?? '')) {
  throw new Error('CREDENTIAL_ENCRYPTION_KEY must be the 32-byte hex key used for this restore set.');
}

function decrypt(encryptedValue) {
  const [ivHex, encryptedHex, authTagHex] = encryptedValue.split(':');
  if (!ivHex || !encryptedHex || !authTagHex) {
    throw new Error('Encrypted credential does not match the stored AES-GCM format.');
  }
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    Buffer.from(keyHex, 'hex'),
    Buffer.from(ivHex, 'hex'),
  );
  decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));
  return decipher.update(encryptedHex, 'hex', 'utf8') + decipher.final('utf8');
}

async function main() {
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 5000,
    query_timeout: 5000,
  });
  await client.connect();
  try {
    const sources = [
      ['Credential', 'Credential'],
      ['VmGuestAccount', 'VM guest account'],
      ['DatabaseAccount', 'Database account'],
    ];
    for (const [table, label] of sources) {
      const { rows } = await client.query(
        `SELECT "encryptedPassword" FROM "${table}" WHERE "encryptedPassword" <> '' LIMIT 1`,
      );
      if (rows.length === 0) throw new Error(`Restore fixture has no encrypted ${label} to verify.`);
      const plaintext = decrypt(rows[0].encryptedPassword);
      if (plaintext.length === 0) throw new Error(`Decrypted ${label} is unexpectedly empty.`);
      process.stdout.write(`${label}: decrypt PASS (plaintext not displayed)\n`);
    }
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
