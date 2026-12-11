import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);

async function readablePhoto(file: File): Promise<Blob> {
  if (!/\.(heic|heif)$/i.test(file.name) && !/^image\/hei[cf]$/i.test(file.type)) {
    return file;
  }
  if (process.platform !== 'darwin') throw new Error('Export the HEIC photo as JPEG or PNG first.');
  const directory = await mkdtemp(join(tmpdir(), 'image-ledger-collage-'));
  try {
    const source = join(directory, 'photo.heic');
    const output = join(directory, 'photo.png');
    await writeFile(source, new Uint8Array(await file.arrayBuffer()));
    await execute('/usr/bin/sips', ['-Z', '1600', '-s', 'format', 'png', source, '--out', output], {timeout: 30000});
    const bytes = await readFile(output);
    return new Blob([new Uint8Array(bytes)], {type: 'image/png'});
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
}

export async function createCollage(files: File[]): Promise<File> {
  if (files.length < 2) throw new Error('Select at least two photos for a collage.');
  const ordered = [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true}));
  const columns = Math.min(4, Math.ceil(Math.sqrt(files.length)));
  const rows = Math.ceil(files.length / columns);
  const tile = Math.min(1024, Math.floor(8192 / rows));
  if (tile < 64) throw new Error('Select fewer photos for a readable collage.');

  const gutter = Math.max(2, Math.round(tile / 100));
  const photoRows: {photos: {blob: Blob; aspect: number}[]; aspect: number}[] = [];
  for (let start = 0; start < ordered.length;) {
    // Balance the rows so a short last row does not leave empty cells.
    const count = Math.ceil((ordered.length - start) / (rows - photoRows.length));
    const photos = [];
    let aspect = 0;
    for (const file of ordered.slice(start, start + count)) {
      try {
        const blob = await readablePhoto(file);
        const bitmap = await createImageBitmap(blob);
        const ratio = bitmap.width / bitmap.height;
        bitmap.close();
        photos.push({blob, aspect: ratio});
        aspect += ratio;
      } catch (error) {
        throw new Error(`Cannot read ${file.name}. ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    photoRows.push({photos, aspect});
    start += count;
  }

  // Each row fills the canvas width. Reserve space for gutters and rounding.
  const totalHeightAtUnitWidth = photoRows.reduce((sum, row) => sum + 1 / row.aspect, 0);
  const heightBudget = 8192 - (rows + 1) * gutter - rows;
  const width = Math.min(columns * tile, Math.floor(heightBudget / totalHeightAtUnitWidth));
  if (width <= (columns + 1) * gutter) throw new Error('These photos are too narrow to fit in a collage.');
  const layout = photoRows.map(({photos, aspect}) => {
    const photoWidth = width - (photos.length + 1) * gutter;
    const height = Math.max(1, Math.round(photoWidth / aspect));
    return {photos, aspect, photoWidth, height};
  });
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = layout.reduce((sum, row) => sum + row.height + gutter, gutter);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not create a canvas for the collage.');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  let y = gutter;
  for (const row of layout) {
    let usedAspect = 0;
    let x = gutter;
    for (const [index, photo] of row.photos.entries()) {
      usedAspect += photo.aspect;
      const right = (index + 1) * gutter + Math.round(row.photoWidth * usedAspect / row.aspect);
      if (right <= x) throw new Error('A photo is too narrow to fit in this collage.');
      const bitmap = await createImageBitmap(photo.blob);
      try {
        ctx.drawImage(bitmap, x, y, right - x, row.height);
      } finally {
        bitmap.close();
      }
      x = right + gutter;
    }
    y += row.height + gutter;
  }
  const jpeg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  if (!jpeg) throw new Error('Could not encode the collage.');
  return new File([jpeg], 'collage.jpg', {type: 'image/jpeg'});
}
