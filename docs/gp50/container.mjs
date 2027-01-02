// Local files only. One ordinary BIN in a ZIP, no extraction to disk.
export const MAX_FILE = 8 * 1024 * 1024;
const MAX_BIN = 4 * 1024 * 1024;
const u16 = (a,i) => a[i] | a[i+1] << 8;
const u32 = (a,i) => (u16(a,i) | u16(a,i+2) << 16) >>> 0;
const bad = message => { throw new Error(message); };

export async function inflate(bytes, format, size) {
  if (!size || size > MAX_BIN) bad('Недопустимый размер распакованного файла.');
  if (!globalThis.DecompressionStream) bad('Распакуйте ZIP вручную и выберите BIN.');
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format)).getReader();
  const result = new Uint8Array(size);
  let offset = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (offset + value.length > size) bad('Превышен размер распакованного BIN.');
      result.set(value, offset);
      offset += value.length;
    }
  } finally { await reader.cancel().catch(() => {}); }
  if (offset !== size) bad('Размер BIN отличается от указанного в архиве.');
  return result;
}

export function crc32(bytes) {
  let c = -1;
  for (const byte of bytes) {
    c ^= byte;
    for (let bit = 0; bit < 8; bit++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0);
  }
  return ~c >>> 0;
}

export async function unpack(bytes) {
  if (!bytes.length || bytes.length > MAX_FILE) bad('Нужен непустой файл до 8 МиБ.');
  if (u32(bytes,0) !== 0x04034b50) {
    if (bytes.length > MAX_BIN) bad('BIN больше 4 МиБ.');
    return bytes;
  }
  let end = bytes.length - 22;
  const floor = Math.max(0, end - 65535);
  while (end >= floor && (u32(bytes,end) !== 0x06054b50 || end + 22 + u16(bytes,end+20) !== bytes.length)) end--;
  if (end < floor || u32(bytes,end+4) !== 0) bad('Нужен полный ZIP из одного тома.');
  const count = u16(bytes,end+10);
  let pos = u32(bytes,end+16);
  if (count > 128 || u16(bytes,end+8) !== count || pos + u32(bytes,end+12) !== end)
    bad('Некорректный каталог ZIP.');
  const directory = pos;
  let entry;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > end || u32(bytes,pos) !== 0x02014b50) bad('Повреждён каталог ZIP.');
    const nameSize = u16(bytes,pos+28);
    const next = pos + 46 + nameSize + u16(bytes,pos+30) + u16(bytes,pos+32);
    if (next > end) bad('Обрыв каталога ZIP.');
    const name = bytes.subarray(pos+46,pos+46+nameSize);
    if (/\.bin$/i.test(new TextDecoder().decode(name))) {
      if (entry) bad('В ZIP несколько BIN. Выберите нужный BIN отдельно.');
      entry = {name, flags:u16(bytes,pos+8), method:u16(bytes,pos+10), crc:u32(bytes,pos+16),
        packed:u32(bytes,pos+20), size:u32(bytes,pos+24), local:u32(bytes,pos+42)};
    }
    pos = next;
  }
  if (pos !== end || !entry) bad('Нужен ZIP с одним файлом BIN внутри.');
  const {name, flags, method, crc, packed, size, local} = entry;
  if (flags & ~0x80e || ![0,8].includes(method) || !size || size > MAX_BIN ||
      local+30 > directory || u32(bytes,local) !== 0x04034b50 || flags !== u16(bytes,local+6) ||
      method !== u16(bytes,local+8) || name.length !== u16(bytes,local+26) ||
      name.some((v,i) => bytes[local+30+i] !== v)) bad('Формат ZIP не поддерживается. Выберите BIN отдельно.');
  const start = local + 30 + name.length + u16(bytes,local+28);
  if (start + packed > directory || !packed) bad('Оборванный файл в ZIP.');
  const raw = bytes.subarray(start,start+packed);
  const binary = method === 8 ? await inflate(raw,'deflate-raw',size) : raw;
  if (binary.length !== size || crc32(binary) !== crc) bad('Не совпала контрольная сумма ZIP.');
  return binary;
}

// Bounded LZO1X decoder for the single known V1.1.0 payload (digest checked first).
// State is the number of literal bytes following the previous match, or 4 after a full literal run.
function lzo1x(src, size) {
  const out = new Uint8Array(size);
  let p = 0, w = 0, state = 0;
  function read() {
    if (p >= src.length) bad('Обрыв LZO.');
    return src[p++];
  }
  function extended(base) {
    let n = base, v;
    while ((v = read()) === 0) n += 255;
    return n + v;
  }
  function literals(n) {
    if (p+n > src.length || w+n > size) bad('Ошибка длины LZO.');
    out.set(src.subarray(p,p+n),w);
    p += n; w += n; state = Math.min(n,4);
  }
  if (src[0] > 17) literals(read()-17);
  for (;;) {
    const op = read();
    let length, distance, tail;
    if (op < 16 && !state) {
      literals((op || extended(15)) + 3);
      continue;
    }
    if (op < 16 || op >= 64) {
      tail = op & 3;
      if (op >= 64) {
        length = (op >> 5) + 1;
        distance = 1 + ((op >> 2) & 7) + (read() << 3);
      } else {
        length = state === 4 ? 3 : 2;
        distance = (state === 4 ? 2049 : 1) + (op >> 2) + (read() << 2);
      }
    } else {
      const mask = op >= 32 ? 31 : 7;
      length = ((op & mask) || extended(mask)) + 2;
      const pair = read() | (read() << 8);
      tail = pair & 3;
      distance = pair >>> 2;
      if (op >= 32) distance++;
      else {
        distance += (op & 8) << 11;
        if (!distance) {
          if (op !== 17 || tail || p !== src.length || w !== size) bad('Некорректное завершение LZO.');
          return out;
        }
        distance += 16384;
      }
    }
    if (distance > w || w+length > size) bad('Выход за границу LZO.');
    for (let i=0; i<length; i++,w++) out[w] = out[w-distance];
    literals(tail);
  }
}

export const LAB = '16d87d54c784064827940a0630de0caa0b009550b5b945f635aa15513d46397f';
export const V105 = 'a5f6b6fdf24da12788baddc90d6d383a545a8a755dca3650030372ba54932927';
export const V110 = '0e14f2b0293be233db3da8dc3573bf9135dddc575992055570842433dadae836';
const layout = [[0x63,0x200000,'DSP'],[0x67,0x240000,'Данные DSP'],[0x66,0x280000,'Модели'],
                [0x62,0,'Контроллер'],[0x65,0x190000,'Пресеты']];
export async function digest(bytes) {
  const hash = await crypto.subtle.digest('SHA-256',bytes);
  return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
export function crc16(bytes) {
  let v = 0xffff;
  for (const b of bytes) {
    v ^= b;
    for(let i=0;i<8;i++) v = (v >>> 1) ^ (v & 1 ? 0xa001 : 0);
  }
  return ((v & 255) << 8) | (v >>> 8);
}

export async function inspect(file) {
  const a = await unpack(file);
  if (a.length < 56 || u32(a,0) !== 0x57465448) bad('Нужна прошивка HTFW для Valeton GP-50.');
  if (String.fromCharCode(...a.slice(12,17)) !== 'GP-50' || a.slice(17,28).some(Boolean))
    bad('Другая модель устройства. Принимаются только файлы GP-50.');
  const hash = await digest(a);
  const name = hash === V105 ? 'Valeton 1.0.5' : hash === V110 ? 'Valeton 1.1.0' :
               hash === LAB ? 'BRK50 0.1.0-lab.4.1' : null;
  const n = a[34], base = 56+16*n, size = u32(a,36);
  if (![2,5].includes(n) || a.length < base || u32(a,8) !== a.length || !size || size > MAX_BIN)
    bad('Неверный размер или состав контейнера GP-50.');
  const entries = n === 5 ? layout : [layout[0],layout[3]];
  const compressed = a[33] !== 0;
  if (compressed && (hash !== V110 || u32(a,base) !== size)) bad('Сжатый BIN отличается от заводского 1.1.0.');
  const payload = compressed ? lzo1x(a.subarray(base+4),size) : a.subarray(base);
  if (payload.length !== size) bad('Ошибка длины блока данных.');
  // The independent Python replay unpacks the same stock file with lzokay.
  if (hash===V110 && await digest(payload)!=='f98afe583961eb8a883785d139daff88eb0b34a2a5a16b13d5f5654fbb1a5afd')
    bad('Результат распаковки 1.1.0 отличается от контрольного.');
  let cursor = 0;
  const sections = entries.map(([id,address,title],i) => {
    const j = 56+16*i, crc = u16(a,j), len = u32(a,j+12);
    if (a[j+2] || a[j+3] !== id || u32(a,j+4) !== address || u32(a,j+8) !== cursor ||
        !len || cursor + len > size) bad('Неверная разметка секции «'+title+'».');
    const data = payload.subarray(cursor,cursor+len);
    if (crc16(data) !== crc) bad('Ошибка CRC секции «'+title+'».');
    cursor += len;
    return {id,title,address,crc,len,data};
  });
  if (cursor !== size) bad('Лишние данные в конце прошивки.');
  if (!name) bad('Секции прошли проверку CRC, но SHA-256 файла нет в списке известных сборок.');
  return {name, hash, compressed, bytes:a.length, size, sections};
}
