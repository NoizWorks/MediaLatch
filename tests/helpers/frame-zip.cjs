'use strict';
const { crc32, deflateRawSync } = require('node:zlib');

module.exports = function frameZip(names, payload) {
  const local=[], central=[];
  let offset=0;
  for (const name of names) {
    const {bytes:raw,method}=payload(name);
    const compressed=method === 8 ? deflateRawSync(raw) : raw;
    const bytes=Buffer.from(name), crc=crc32(raw);
    const head=Buffer.alloc(30), entry=Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50);
    head.writeUInt16LE(20,4);
    head.writeUInt16LE(method,8);
    head.writeUInt32LE(crc,14);
    head.writeUInt32LE(compressed.length,18);
    head.writeUInt32LE(raw.length,22);
    head.writeUInt16LE(bytes.length,26);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(20,4);
    entry.writeUInt16LE(20,6);
    entry.writeUInt16LE(method,10);
    entry.writeUInt32LE(crc,16);
    entry.writeUInt32LE(compressed.length,20);
    entry.writeUInt32LE(raw.length,24);
    entry.writeUInt16LE(bytes.length,28);
    entry.writeUInt32LE(offset,42);
    local.push(head,bytes,compressed);
    central.push(entry,bytes);
    offset+=head.length+bytes.length+compressed.length;
  }
  const directory=Buffer.concat(central), end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(names.length,8);
  end.writeUInt16LE(names.length,10);
  end.writeUInt32LE(directory.length,12);
  end.writeUInt32LE(offset,16);
  return Buffer.concat([...local,directory,end]);
};
