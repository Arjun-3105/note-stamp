import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCredentialDocument, canonicalJson, credentialHash } from '../document';

test('canonicalJson sorts keys at every level and drops undefined', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: undefined } }), '{"a":{"d":[3,{"y":2,"z":1}]},"b":1}');
});

test('credentialHash does not depend on key order', () => {
  const a = { name: 'x', subject: { id: 'did:pkh:eip155:0x1', score: 90 }, list: [1, 2] };
  const b = { list: [1, 2], subject: { score: 90, id: 'did:pkh:eip155:0x1' }, name: 'x' };
  assert.equal(credentialHash(a), credentialHash(b));
  assert.match(credentialHash(a), /^0x[0-9a-f]{64}$/);
  assert.notEqual(credentialHash(a), credentialHash({ ...a, name: 'y' }));
});

test('buildCredentialDocument embeds a hash that matches its credential', () => {
  const input = {
    badgeId: '11111111-2222-3333-4444-555555555555',
    title: 'Certified: <React> & Hooks',
    skill: 'React Hooks',
    type: 'skill',
    score: 92,
    issuedOn: '2026-12-05T10:00:00.000Z',
    recipientWallet: '0x000000000000000000000000000000000000dEaD',
    appUrl: 'https://app.example.com/',
    issuerName: 'LearnLoop',
    evidence: { quizAttemptId: 'att-1', questionCount: 12, repoUrl: 'https://github.com/o/r', commitSha: 'abc123', repoScore: 81 },
  };
  const doc = buildCredentialDocument(input);
  assert.equal(doc.verifyUrl, 'https://app.example.com/verify/11111111-2222-3333-4444-555555555555');
  assert.equal(doc.metadata.external_url, doc.verifyUrl);
  assert.equal(doc.hash, credentialHash(doc.credential));
  assert.equal(doc.metadata.credentialHash, doc.hash);
  assert.equal(doc.credential.credentialSubject.id, `did:pkh:eip155:${input.recipientWallet}`);
  assert.equal(doc.credential.evidence.length, 2);
  assert.match(String(doc.credential.evidence[1].id), /\/tree\/abc123$/);
  // The SVG must escape markup from the title.
  const svg = Buffer.from(doc.metadata.image.split(',')[1], 'base64').toString();
  assert.ok(svg.includes('&lt;React&gt; &amp; Hooks'));
  assert.ok(!svg.includes('<React>'));
  // Same input, same hash.
  assert.equal(buildCredentialDocument(input).hash, doc.hash);
});
