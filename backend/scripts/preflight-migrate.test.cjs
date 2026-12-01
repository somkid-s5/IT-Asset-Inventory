const assert = require('node:assert/strict');
const test = require('node:test');

const { assertNoUnsafeMigrationData } = require('./preflight-migrate.cjs');

test('blocks migration before schema changes when legacy Ticket rows exist', () => {
  assert.throws(
    () =>
      assertNoUnsafeMigrationData({
        Client: 1,
        Ticket: 1,
        TicketComment: 2,
        legacyTicketAuditLogs: 1,
      }),
    /migration blocked.*Ticket=1.*TicketComment=2/i,
  );
});

test('blocks when only ticket-related audit history remains', () => {
  assert.throws(
    () =>
      assertNoUnsafeMigrationData({
        Client: 0,
        Ticket: 0,
        TicketComment: 0,
        legacyTicketAuditLogs: 7,
      }),
    /legacyTicketAuditLogs=7/i,
  );
});

test('allows an empty database or empty legacy tables through preflight', () => {
  assert.deepEqual(assertNoUnsafeMigrationData({}), []);
  assert.deepEqual(
    assertNoUnsafeMigrationData({
      Client: 0,
      Ticket: 0,
      TicketComment: 0,
      legacyTicketAuditLogs: 0,
      KnowledgeArticle: 0,
    }),
    [],
  );
});

test('blocks before migration when legacy KnowledgeArticle rows would be dropped', () => {
  assert.throws(
    () => assertNoUnsafeMigrationData({ KnowledgeArticle: 2 }),
    /migration blocked.*KnowledgeArticle=2/i,
  );
});

test('does not block for inventory audit records outside the legacy ticket actions', () => {
  assert.deepEqual(
    assertNoUnsafeMigrationData({ legacyTicketAuditLogs: 0 }),
    [],
  );
});
