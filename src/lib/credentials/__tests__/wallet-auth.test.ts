import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import { buildLinkMessage, newNonce, verifyLinkSignature, type LinkMessageInput } from '../wallet-auth';

const input: LinkMessageInput = {
  domain: 'app.example.com',
  uri: 'https://app.example.com',
  chainId: 11155111,
  nonce: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
  issuedAt: '2026-12-05T10:00:00.000Z',
  expiresAt: '2026-12-05T10:10:00.000Z',
};

test('newNonce is 32 hex characters and unique', () => {
  const a = newNonce();
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.notEqual(a, newNonce());
});

test('buildLinkMessage follows the EIP-4361 layout', () => {
  const msg = buildLinkMessage(input, '0x000000000000000000000000000000000000dEaD').split('\n');
  assert.equal(msg[0], 'app.example.com wants you to sign in with your Ethereum account:');
  assert.equal(msg[1], '0x000000000000000000000000000000000000dEaD');
  assert.equal(msg[2], '');
  assert.ok(msg.includes('URI: https://app.example.com'));
  assert.ok(msg.includes('Version: 1'));
  assert.ok(msg.includes('Chain ID: 11155111'));
  assert.ok(msg.includes(`Nonce: ${input.nonce}`));
  assert.ok(msg.includes(`Issued At: ${input.issuedAt}`));
  assert.ok(msg.includes(`Expiration Time: ${input.expiresAt}`));
});

test('verifyLinkSignature accepts the owner and rejects everyone else', async () => {
  const owner = Wallet.createRandom();
  const other = Wallet.createRandom();
  const sig = await owner.signMessage(buildLinkMessage(input, owner.address));

  assert.equal(verifyLinkSignature(input, owner.address, sig), true);
  assert.equal(verifyLinkSignature(input, owner.address.toLowerCase(), sig), true, 'address case does not matter');
  assert.equal(verifyLinkSignature(input, other.address, sig), false, 'signature is bound to the address');
  assert.equal(verifyLinkSignature({ ...input, nonce: 'ffff' }, owner.address, sig), false, 'signature is bound to the nonce');
  assert.equal(verifyLinkSignature({ ...input, expiresAt: '2027-01-01T00:00:00.000Z' }, owner.address, sig), false);
  assert.equal(verifyLinkSignature(input, 'not-an-address', sig), false);
  assert.equal(verifyLinkSignature(input, owner.address, 'garbage'), false);

  const otherSig = await other.signMessage(buildLinkMessage(input, owner.address));
  assert.equal(verifyLinkSignature(input, owner.address, otherSig), false, "another wallet cannot sign for the owner");
});
