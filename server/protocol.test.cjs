const { test } = require('node:test');
const assert = require('node:assert/strict');
const { decodePacket } = require('./protocol.cjs');
const json = value => Buffer.from(JSON.stringify(value));
test('JSON, matrix, invalid values and statistics', () => {
  const depth = Array(64).fill(1);
  depth[0] = 0; depth[1] = -1; depth[2] = 65.535; depth[3] = null;
  depth[4] = 0.2; depth[5] = 2;
  const frame = decodePacket(json({ width: 8, height: 8, unit: 'm', source: 'mock', depth }));
  assert.equal(frame.unit, 'm');
  assert.equal(frame.valid, 60); assert.equal(frame.nearest, 0.2);
  assert.equal(frame.farthest, 2); assert.equal(frame.mean, 1.003);
  assert.equal(frame.source, 'mock'); assert.deepEqual(frame.depth.slice(0, 4), [null, null, null, null]);
  assert.equal(decodePacket(json(Array.from({ length: 8 }, () => Array(8).fill(0.7)))).mean, 0.7);
  assert.equal(decodePacket(json(Array(64).fill(0))).nearest, null);
});
test('uint16 little endian and minimum-sized JSON arrays', () => {
  const buffer = Buffer.alloc(128);
  for (let i = 0; i < 64; i++) buffer.writeUInt16LE(123 + i, i * 2);
  assert.equal(decodePacket(buffer).depth[63], 0.186);
  assert.equal(decodePacket(json(Array(64).fill(1))).valid, 64);
  assert.equal(decodePacket(json(Array(64).fill(1).map((v, i) => i === 0 ? 0 : v))).valid, 63);
});
test('metres retain fractional precision and legacy millimetres normalize once', () => {
  const depth = Array(64).fill(1.2344);
  depth[0] = 0.001; depth[1] = 4; depth[2] = 5.25;
  const frame = decodePacket(json({ unit: 'm', depth }));
  assert.equal(frame.nearest, 0.001);
  assert.equal(frame.farthest, 5.25);
  assert.equal(frame.depth[3], 1.234);
  const legacy = decodePacket(json({ unit: 'mm', depth: Array(64).fill(1234) }));
  assert.equal(legacy.unit, 'm');
  assert.equal(legacy.mean, 1.234);
  assert.equal(decodePacket(json({ depth: Array(64).fill(1.234) })).mean, 1.234);
  assert.equal(decodePacket(json({ unit: 'mm', depth: Array(64).fill(65535) })).valid, 0);
  const binary = Buffer.alloc(128, 255);
  binary.writeUInt16LE(1, 0);
  const converted = decodePacket(binary);
  assert.equal(converted.valid, 1);
  assert.equal(converted.nearest, 0.001);
});
test('reject malformed shape, units, mixed strings and nonfinite samples', () => {
  for (const value of [{}, null, { depth: Array(64).fill(1), unit: 'cm' },
    { depth: Array(64).fill(1), width: 4 }, Array(63).fill(1),
    Array(64).fill('900'), Array.from({ length: 8 }, () => Array(7).fill(1))])
    assert.throws(() => decodePacket(json(value)));
  assert.throws(() => decodePacket(Buffer.alloc(127)));
  assert.throws(() => decodePacket(Buffer.from('not json')));
});
