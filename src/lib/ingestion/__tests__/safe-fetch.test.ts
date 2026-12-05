import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isBlockedAddress, assertAllowedUrl, normalizeUserUrl } from '../safe-fetch';

test('blocks private, loopback, link-local, CGNAT, metadata and reserved IPv4', () => {
  for (const ip of [
    '0.0.0.0', '10.1.2.3', '100.64.0.1', '100.127.255.254', '127.0.0.1', '169.254.169.254',
    '172.16.0.1', '172.31.255.255', '192.168.1.1', '192.0.2.5', '198.18.0.1', '224.0.0.1', '255.255.255.255',
  ]) {
    assert.equal(isBlockedAddress(ip), true, ip);
  }
});

test('allows public IPv4', () => {
  for (const ip of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.32.0.1', '100.128.0.1', '11.0.0.1']) {
    assert.equal(isBlockedAddress(ip), false, ip);
  }
});

test('blocks special IPv6 including IPv4-mapped forms', () => {
  for (const ip of [
    '::', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1%eth0', 'ff02::1', '2001:db8::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:169.254.169.254', '::ffff:10.0.0.1',
    '64:ff9b::a00:1', '2002:c0a8:0101::1',
  ]) {
    assert.equal(isBlockedAddress(ip), true, ip);
  }
});

test('allows public IPv6', () => {
  for (const ip of ['2606:4700:4700::1111', '2001:4860:4860::8888', '::ffff:8.8.8.8', '2002:0808:0808::1']) {
    assert.equal(isBlockedAddress(ip), false, ip);
  }
});

test('rejects non-addresses', () => {
  assert.equal(isBlockedAddress('example.com'), true);
  assert.equal(isBlockedAddress(''), true);
});

test('URL policy', () => {
  assert.equal(normalizeUserUrl('example.com/a#frag').toString(), 'https://example.com/a');
  const bad = [
    'ftp://example.com/file',
    'file:///etc/passwd',
    'http://localhost:3000/',
    'http://127.0.0.1/',
    'http://[::1]/',
    'http://169.254.169.254/latest/meta-data/',
    'https://example.com:8443/',
    'https://user:pass@example.com/',
    'http://service.internal/',
  ];
  for (const url of bad) {
    assert.throws(() => assertAllowedUrl(new URL(url)), /./, url);
  }
  assert.doesNotThrow(() => assertAllowedUrl(new URL('https://example.com:443/ok')));
  assert.doesNotThrow(() => assertAllowedUrl(new URL('http://example.com/ok')));
});
