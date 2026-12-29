import PDFDocument from 'pdfkit';
import { addressLines } from '../shared/document.ts';
import type { Recipient } from '../shared/quote.ts';
import type { Settings } from '../shared/settings.ts';

const millimetre = 72 / 25.4;

/** A label to try the packing with. It says that no parcel service takes it. */
export async function sampleLabel(parcel: {
  reference: string;
  sender: Settings['company'];
  recipient: Recipient;
}): Promise<Buffer> {
  const width = 103 * millimetre;
  const height = 150 * millimetre;
  const pdf = new PDFDocument({ size: [width, height], margin: 18 });
  const chunks: Buffer[] = [];
  const finished = new Promise<void>((resolve, reject) => {
    pdf.on('data', (chunk: Buffer) => chunks.push(chunk));
    pdf.on('end', resolve);
    pdf.on('error', reject);
  });
  const { sender, recipient } = parcel;
  pdf.rect(9, 9, width - 18, height - 18).stroke();
  pdf.fontSize(26).text('MUSTER', { align: 'center' });
  pdf
    .fontSize(8)
    .text('Kein Versandetikett / not a shipping label', { align: 'center' });
  pdf.moveDown(2).fontSize(8);
  pdf.text(
    [sender.name, sender.street, `${sender.postalCode} ${sender.city}`].join(
      ', '
    )
  );
  pdf.moveDown(1.5).fontSize(14);
  // The built-in font has no Turkish or Polish letters; a sample may lack them.
  for (const line of addressLines(recipient)) pdf.text(line);
  pdf.moveDown(2).fontSize(10).text(parcel.reference);
  pdf.end();
  await finished;
  return Buffer.concat(chunks);
}
