import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = path.resolve(fileURLToPath(import.meta.url), '../../assets/placeholders');

const items = [
  { slug: 'casa-esterno', label: 'Casa esterno', width: 1600, height: 900 },
  { slug: 'ingresso', label: 'Ingresso', width: 1600, height: 900 },
  { slug: 'galleria-corridoio', label: 'Galleria corridoio', width: 1600, height: 900 },
  { slug: 'muro-bianco', label: 'Muro bianco', width: 1600, height: 900 },
  { slug: 'studio', label: 'Studio', width: 1600, height: 900 },
  { slug: 'cavalletto', label: 'Cavalletto', width: 800, height: 1000 },
  { slug: 'quadro-piccolo', label: 'Quadro piccolo', width: 300, height: 300 },
  { slug: 'quadro-medio', label: 'Quadro medio', width: 500, height: 500 },
  { slug: 'quadro-grande', label: 'Quadro grande', width: 800, height: 800 },
  { slug: 'quadro-orizzontale', label: 'Quadro orizzontale', width: 800, height: 500 },
  { slug: 'quadro-verticale', label: 'Quadro verticale', width: 500, height: 800 },
  { slug: 'quadro-tondo', label: 'Quadro tondo', width: 500, height: 500, shape: 'circle' },
];

function svgFor({ label, width, height, shape }) {
  const shapeEl =
    shape === 'circle'
      ? `<circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) / 2 - 4}" fill="#e4ddd4" stroke="#b9ac9a" stroke-width="2" />`
      : `<rect x="2" y="2" width="${width - 4}" height="${height - 4}" fill="#e4ddd4" stroke="#b9ac9a" stroke-width="2" />`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  ${shapeEl}
  <text x="50%" y="48%" text-anchor="middle" font-family="sans-serif" font-size="${Math.max(14, Math.min(width, height) * 0.06)}" fill="#5a5551">${label}</text>
  <text x="50%" y="58%" text-anchor="middle" font-family="sans-serif" font-size="${Math.max(12, Math.min(width, height) * 0.045)}" fill="#8a8178">${width}×${height}</text>
</svg>
`;
}

fs.mkdirSync(outDir, { recursive: true });

for (const item of items) {
  const filePath = path.join(outDir, `${item.slug}.svg`);
  fs.writeFileSync(filePath, svgFor(item));
  console.log(`Written ${path.relative(process.cwd(), filePath)}`);
}
