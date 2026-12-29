import { demoPhone } from './demo-phone.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { limits, loginLimits } from './limits.mjs';
import { backupAddress, networkAddress, sourceKey } from './source.mjs';

test('同一 IPv6 /64 共用计数，IPv4 映射形式与原地址一致', async () => {
  const identify = sourceKey('a'.repeat(32));
  assert.equal(await identify('2001:db8:abcd:3::1'), await identify('2001:0db8:abcd:0003:1234:5678:9abc:def0'));
  assert.notEqual(await identify('2001:db8:abcd:3::1'), await identify('2001:db8:abcd:4::1'));
  assert.equal(await identify('192.0.2.4'), await identify('::ffff:192.0.2.4'));
  assert.equal(networkAddress('192.0.2.4, 198.51.100.1'), null);
});

test('备用入口只接受已指定的 nginx 对端发出的来源头', () => {
  assert.equal(backupAddress('::ffff:127.0.0.1', '127.0.0.1', '192.0.2.4'), '192.0.2.4');
  assert.equal(backupAddress('127.0.0.2', '127.0.0.1', '192.0.2.4'), null);
  assert.equal(backupAddress('127.0.0.2', null, '192.0.2.4'), '127.0.0.2');
});

test('苏州活动日 12:00 到达时只关闭新绑定上限', () => {
  const input = { source: 'test-source', device: 'test-device', phone: demoPhone(19), code: null, item: 'test' };
  const before = loginLimits({ ...input, now: limits.firstBindingUntil - 1 }).args;
  const after = loginLimits({ ...input, now: limits.firstBindingUntil }).args;
  assert.equal(before.bindActive, 1);
  assert.equal(after.bindActive, 0);
  assert.equal(after.failCap, before.failCap);
});
