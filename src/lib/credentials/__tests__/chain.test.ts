import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chainName, explorerBase, explorerTokenUrl, explorerTxUrl, shortAddress } from '../chain';

const TX = `0x${'ab'.repeat(32)}`;
const CONTRACT = '0x000000000000000000000000000000000000dead';

test('explorer URLs follow the chain id', () => {
  delete process.env.NEXT_PUBLIC_EXPLORER_URL;
  delete process.env.NEXT_PUBLIC_CHAIN_ID;
  delete process.env.CHAIN_ID;
  assert.equal(explorerTxUrl(TX, 11155111, ''), `https://sepolia.etherscan.io/tx/${TX}`);
  assert.equal(explorerTxUrl(TX, 137, ''), `https://polygonscan.com/tx/${TX}`);
  assert.equal(explorerTxUrl(TX, 84532, ''), `https://sepolia.basescan.org/tx/${TX}`);
  assert.equal(explorerTxUrl(TX, 999999, ''), null, 'unknown chains have no explorer');
  assert.equal(chainName(80002), 'Polygon Amoy');
});

test('explorerTxUrl rejects anything that is not a transaction hash', () => {
  assert.equal(explorerTxUrl('0x7d45...ab12', 11155111, ''), null);
  assert.equal(explorerTxUrl(null, 11155111, ''), null);
  assert.equal(explorerTxUrl(`${TX}00`, 11155111, ''), null);
});

test('the explorer override only applies to the configured chain', () => {
  process.env.NEXT_PUBLIC_CHAIN_ID = '80002';
  try {
    assert.equal(explorerBase(80002, 'https://explorer.example/'), 'https://explorer.example');
    assert.equal(explorerBase(11155111, 'https://explorer.example/'), 'https://sepolia.etherscan.io');
    assert.equal(explorerBase(null, 'https://explorer.example'), 'https://explorer.example');
  } finally {
    delete process.env.NEXT_PUBLIC_CHAIN_ID;
  }
});

test('explorerTokenUrl checksums the contract and needs a numeric token id', () => {
  assert.equal(
    explorerTokenUrl(CONTRACT, '42', 11155111, ''),
    'https://sepolia.etherscan.io/nft/0x000000000000000000000000000000000000dEaD/42'
  );
  assert.equal(explorerTokenUrl(CONTRACT, 'abc', 11155111, ''), null);
  assert.equal(explorerTokenUrl('0x8a3f...91c2', '1', 11155111, ''), null);
});

test('shortAddress', () => {
  assert.equal(shortAddress('0x000000000000000000000000000000000000dEaD'), '0x0000…dEaD');
  assert.equal(shortAddress(null), '');
});
