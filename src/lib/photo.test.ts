import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { PHOTO_MAX_INPUT_BYTES, PhotoError, preparePhoto, sniffImageType, stripJpegMetadata } from './photo';

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));

function ftyp(major: string, compatible: string[]): Uint8Array<ArrayBuffer> {
  const size = 16 + compatible.length * 4;
  return new Uint8Array([0, 0, 0, size, ...ascii('ftyp'), ...ascii(major), 0, 0, 0, 0, ...compatible.flatMap(ascii)]);
}

describe('sniffImageType', () => {
  test('recognizes JPEG, PNG, and WebP by their magic bytes', () => {
    assert.equal(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 0])), 'jpeg');
    assert.equal(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])), 'png');
    assert.equal(sniffImageType(new Uint8Array([...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WEBPVP8 ')])), 'webp');
  });

  test('flags HEIC and HEIF brands', () => {
    assert.equal(sniffImageType(ftyp('heic', ['mif1', 'heic'])), 'heic');
    assert.equal(sniffImageType(ftyp('mif1', ['heix'])), 'heic');
  });

  test('AVIF, video, and garbage are not accepted', () => {
    assert.equal(sniffImageType(ftyp('avif', ['mif1', 'miaf'])), null);
    assert.equal(sniffImageType(ftyp('mif1', ['avif'])), null);
    assert.equal(sniffImageType(ftyp('isom', ['mp41'])), null);
    assert.equal(sniffImageType(new TextEncoder().encode('%PDF-1.7 hello')), null);
    assert.equal(sniffImageType(new Uint8Array([0xff, 0xd8])), null);
    assert.equal(sniffImageType(new Uint8Array()), null);
  });
});

/** One JPEG segment: marker, big-endian length (which counts itself), payload. */
function segment(marker: number, payload: number[]): number[] {
  const length = payload.length + 2;
  return [0xff, marker, length >> 8, length & 0xff, ...payload];
}

describe('stripJpegMetadata', () => {
  const jfif = segment(0xe0, [...ascii('JFIF\0'), 1, 1, 0, 0, 72, 0, 72, 0, 0]);
  const icc = segment(0xe2, [...ascii('ICC_PROFILE\0'), 1, 1, 9, 9]);
  const adobe = segment(0xee, [...ascii('Adobe'), 0, 100, 0, 0, 0, 0, 1]);
  const tables = [...segment(0xdb, [0, ...new Array<number>(64).fill(1)]), ...segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0])];
  const scan = [...segment(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0xff, 0x00, 0x34, 0xff, 0xd9];
  // What Safari's encoder adds to a canvas JPEG (an EXIF block and a Photoshop block), plus a GPS-bearing XMP packet,
  // a JFXX thumbnail, and a comment.
  const exif = segment(0xe1, [...ascii('Exif\0\0MM\0*\0\0\0\x08\0\0')]);
  const xmp = segment(0xe1, ascii('http://ns.adobe.com/xap/1.0/\0<exif:GPSLatitude>38,59.2N</exif:GPSLatitude>'));
  const photoshop = segment(0xed, ascii('Photoshop 3.0\x008BIM'));
  const thumbnail = segment(0xe0, [...ascii('JFXX\0'), 0x10, 0xff, 0xd8, 0xff, 0xd9]);
  const comment = segment(0xfe, ascii('E2E Camera Co'));

  const strip = async (bytes: number[]) =>
    [...new Uint8Array(await (await stripJpegMetadata(new Blob([new Uint8Array(bytes)]))).arrayBuffer())];

  test('drops EXIF, XMP, Photoshop/IPTC, thumbnails, and comments, and keeps what decoding needs', async () => {
    const jpeg = [0xff, 0xd8, ...jfif, ...exif, ...xmp, ...photoshop, ...thumbnail, ...icc, ...adobe, ...comment, ...tables, ...scan];
    assert.deepEqual(await strip(jpeg), [0xff, 0xd8, ...jfif, ...icc, ...adobe, ...tables, ...scan]);
  });

  test('keeps every segment of a JPEG without metadata, and skips fill bytes between segments', async () => {
    const jpeg = [0xff, 0xd8, ...jfif, 0xff, ...tables, ...scan];
    assert.deepEqual(await strip(jpeg), [0xff, 0xd8, ...jfif, ...tables, ...scan]);
  });

  test('refuses a file it cannot walk instead of passing its metadata on', async () => {
    const unreadable = (error: unknown) => error instanceof PhotoError && error.code === 'UNREADABLE';
    await assert.rejects(strip([0x89, 0x50, ...tables, ...scan]), unreadable);
    // A segment whose length runs past the end, and a file that ends before the image data.
    await assert.rejects(strip([0xff, 0xd8, 0xff, 0xe1, 0x40, 0x00, ...ascii('Exif\0\0')]), unreadable);
    await assert.rejects(strip([0xff, 0xd8, ...jfif, ...exif]), unreadable);
  });
});

describe('preparePhoto', () => {
  test('refuses files over 15 MB before reading them', async () => {
    const file = new File([new Uint8Array(PHOTO_MAX_INPUT_BYTES + 1)], 'big.jpg', { type: 'image/jpeg' });
    await assert.rejects(preparePhoto(file), (error) => error instanceof PhotoError && error.code === 'TOO_LARGE');
  });

  test('an undecodable HEIC gets the HEIC advice, and non-images are rejected by content, not by name', async () => {
    // Only an ftyp box, no image data: neither the browser nor the HEIC decoder can read it.
    const heic = new File([ftyp('heic', ['mif1'])], 'photo.jpg', { type: 'image/jpeg' });
    await assert.rejects(preparePhoto(heic), (error) => error instanceof PhotoError && error.code === 'HEIC');
    const text = new File(['not an image at all'], 'photo.jpg', { type: 'image/jpeg' });
    await assert.rejects(preparePhoto(text), (error) => error instanceof PhotoError && error.code === 'UNSUPPORTED');
  });
});
