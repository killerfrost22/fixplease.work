// Builds a JPEG that carries the metadata a phone photo would: camera make and model, a timestamp, and GPS. The test
// photo is made at run time (the browser draws it, this adds the EXIF), so the repo holds no binary fixture.
import type { Coordinates } from '../shared/types.js';

export const CAMERA_MAKE = 'E2E Camera Co';

const BYTE = 1;
const ASCII = 2;
const LONG = 4;
const RATIONAL = 5;

interface Entry {
  tag: number;
  type: number;
  count: number;
  /** The value, little-endian. */
  data: Buffer;
}

const ascii = (tag: number, text: string): Entry => {
  const data = Buffer.from(`${text}\0`, 'latin1');
  return { tag, type: ASCII, count: data.length, data };
};

const long = (tag: number, value: number): Entry => {
  const data = Buffer.alloc(4);
  data.writeUInt32LE(value);
  return { tag, type: LONG, count: 1, data };
};

/** Degrees, minutes, and seconds (to a ten-thousandth), as three rationals. */
function dms(tag: number, value: number): Entry {
  const abs = Math.abs(value);
  const degrees = Math.floor(abs);
  const minutes = Math.floor((abs - degrees) * 60);
  const seconds = Math.round(((abs - degrees) * 60 - minutes) * 60 * 10_000);
  const data = Buffer.alloc(24);
  [degrees, 1, minutes, 1, seconds, 10_000].forEach((part, index) => data.writeUInt32LE(part, index * 4));
  return { tag, type: RATIONAL, count: 3, data };
}

/** One IFD at `offset` from the TIFF header: entries sorted by tag, values over 4 bytes after them. */
function ifd(entries: Entry[], offset: number): Buffer {
  const sorted = [...entries].sort((a, b) => a.tag - b.tag);
  const table = Buffer.alloc(2 + sorted.length * 12 + 4);
  table.writeUInt16LE(sorted.length);
  const values: Buffer[] = [];
  let valueOffset = offset + table.length;
  sorted.forEach((entry, index) => {
    const at = 2 + index * 12;
    table.writeUInt16LE(entry.tag, at);
    table.writeUInt16LE(entry.type, at + 2);
    table.writeUInt32LE(entry.count, at + 4);
    if (entry.data.length <= 4) {
      entry.data.copy(table, at + 8);
    } else {
      table.writeUInt32LE(valueOffset, at + 8);
      // Values start on even offsets.
      const padded = entry.data.length % 2 ? Buffer.concat([entry.data, Buffer.alloc(1)]) : entry.data;
      values.push(padded);
      valueOffset += padded.length;
    }
  });
  // The next-IFD offset stays 0: no thumbnail.
  return Buffer.concat([table, ...values]);
}

/** `jpeg` with an EXIF (APP1) segment right after its start marker, holding `point` as GPS. */
export function withExif(jpeg: Buffer, point: Coordinates): Buffer {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error('Not a JPEG.');
  const header = Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00]); // "II", 42, IFD0 at 8
  const ifd0Entries = (gpsOffset: number) => [
    ascii(0x010f, CAMERA_MAKE),
    ascii(0x0110, 'Pothole Finder 3000'),
    ascii(0x0132, '2026:12:01 12:00:00'),
    long(0x8825, gpsOffset),
  ];
  // IFD0's size doesn't depend on the pointer's value, so lay it out once to find where the GPS IFD starts.
  const gpsOffset = header.length + ifd(ifd0Entries(0), header.length).length;
  const gps = ifd(
    [
      { tag: 0x0000, type: BYTE, count: 4, data: Buffer.from([2, 3, 0, 0]) },
      ascii(0x0001, point.latitude >= 0 ? 'N' : 'S'),
      dms(0x0002, point.latitude),
      ascii(0x0003, point.longitude >= 0 ? 'E' : 'W'),
      dms(0x0004, point.longitude),
    ],
    gpsOffset,
  );
  const tiff = Buffer.concat([header, ifd(ifd0Entries(gpsOffset), header.length), gps]);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const length = Buffer.alloc(2);
  length.writeUInt16BE(body.length + 2);
  return Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1]), length, body, jpeg.subarray(2)]);
}

/** The markers of a JPEG's segments before the image data, e.g. 0xe0 for APP0 (JFIF), 0xe1 for APP1 (EXIF, XMP). */
export function jpegMarkers(jpeg: Buffer): number[] {
  const markers: number[] = [];
  let at = 2;
  while (at + 4 <= jpeg.length && jpeg[at] === 0xff) {
    const marker = jpeg[at + 1];
    markers.push(marker);
    if (marker === 0xda) break; // start of scan: image data follows
    at += 2 + jpeg.readUInt16BE(at + 2);
  }
  return markers;
}
