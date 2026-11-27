function decodePacket(buffer) {
  // Binary: exactly 64 little-endian uint16 millimetre values, row-major.
  let values, source = 'sensor', seq = null, scale = 1;
  let packet;
  try { packet = JSON.parse(buffer.toString('utf8')); }
  catch (error) { if (buffer.length !== 128) throw new Error('Expected JSON or 128-byte binary frame'); }
  if (packet === undefined && buffer.length === 128) {
    scale = 0.001;
    values = Array.from({ length: 64 }, (_, i) => buffer.readUInt16LE(i * 2));
  } else {
    if (Array.isArray(packet)) values = packet;
    else {
      if (!packet || typeof packet !== 'object') throw new Error('Expected object or array');
      if (packet.width !== undefined && packet.width !== 8) throw new Error('width must be 8');
      if (packet.height !== undefined && packet.height !== 8) throw new Error('height must be 8');
      if (packet.unit !== undefined && !['m', 'mm'].includes(packet.unit)) throw new Error('unit must be m or legacy mm');
      if (packet.unit === 'mm') scale = 0.001;
      values = packet.depth;
      if (packet.source === 'mock') source = 'mock';
      if (Number.isSafeInteger(packet.seq) && packet.seq >= 0) seq = packet.seq;
    }
    if (Array.isArray(values) && values.length === 8
        && values.every(row => Array.isArray(row) && row.length === 8)) values = values.flat();
  }
  if (!Array.isArray(values) || values.length !== 64) throw new Error('Expected 64 depth values');
  if (!values.every(v => v === null || (typeof v === 'number' && Number.isFinite(v))))
    throw new Error('Depth values must be numbers or null');
  // Normalize to metres with 0.001 m precision; zero and sensor sentinels remain invalid.
  const depth = values.map(v => {
    const rounded = v === null ? 0 : Math.round(v * scale * 1000) / 1000;
    return rounded > 0 && rounded < 65.535 ? rounded : null;
  });
  const valid = depth.filter(v => v !== null);
  return {
    width: 8, height: 8, unit: 'm', source, seq, depth,
    valid: valid.length,
    nearest: valid.length ? Math.min(...valid) : null,
    farthest: valid.length ? Math.max(...valid) : null,
    mean: valid.length ? Math.round(valid.reduce((a, b) => a + b, 0) * 1000 / valid.length) / 1000 : null,
  };
}
module.exports = { decodePacket };
