import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import type { Logo } from '../settings-store.ts';
import type { DocumentSection, QuoteDocument } from '../shared/document.ts';
import {
  type Strokes,
  signaturePath,
  signatureSize,
} from '../shared/signature.ts';

const fontFile = (name: string) =>
  fileURLToPath(import.meta.resolve(`@expo-google-fonts/inter/${name}.ttf`));
const fonts = {
  regular: fontFile('400Regular/Inter_400Regular'),
  medium: fontFile('500Medium/Inter_500Medium'),
  bold: fontFile('600SemiBold/Inter_600SemiBold'),
};

const page = { width: 595.28, height: 841.89, margin: 56 };
const left = page.margin;
const width = page.width - 2 * page.margin;
const right = left + width;
const footerTop = page.height - 50;
const bottom = footerTop - 14;

const ink = '#0a0a0c';
const soft = '#5c5e66';
const hairline = '#eaeaec';

type Look = {
  color: string;
  logo: Logo | undefined;
  strokes: Strokes | undefined;
};

/**
 * Lays the document out on A4. Text only comes from `document`, so the file
 * says what the customer's page says.
 */
export async function renderQuotePdf(
  document: QuoteDocument,
  look: Look
): Promise<{ pdf: Buffer; sha256: string }> {
  const pdf = new PDFDocument({
    size: 'A4',
    margin: page.margin,
    // Pages are finished at the end, once their number is known.
    bufferPages: true,
    lang: document.language,
    info: {
      Title: `${document.title} ${document.number}`,
      Author: document.sender.lines[1] ?? '',
    },
  });
  const chunks: Buffer[] = [];
  const finished = new Promise<void>((resolve, reject) => {
    pdf.on('data', (chunk: Buffer) => chunks.push(chunk));
    pdf.on('end', resolve);
    pdf.on('error', reject);
  });
  for (const [name, file] of Object.entries(fonts))
    pdf.registerFont(name, file);

  let y = page.margin;
  /** Starts a new page when `height` no longer fits on this one. */
  const need = (height: number) => {
    if (y + height <= bottom) return;
    pdf.addPage();
    y = page.margin;
  };
  type Font = keyof typeof fonts;
  const write = (
    text: string,
    x: number,
    top: number,
    options: {
      font?: Font;
      size?: number;
      color?: string;
      width?: number;
      align?: 'left' | 'right';
    } = {}
  ): number => {
    pdf
      .font(options.font ?? 'regular')
      .fontSize(options.size ?? 9.5)
      .fillColor(options.color ?? ink)
      .text(text, x, top, {
        width: options.width ?? right - x,
        align: options.align ?? 'left',
        lineGap: 2,
      });
    return pdf.y;
  };
  const rule = (top: number, color = hairline, weight = 0.6) =>
    pdf
      .moveTo(left, top)
      .lineTo(right, top)
      .lineWidth(weight)
      .strokeColor(color)
      .stroke();

  // Head
  let logoEnd = y;
  if (look.logo) {
    pdf.image(look.logo.content, left, y, { fit: [190, 44] });
    logoEnd = y + 44;
  } else {
    logoEnd = write(document.sender.lines[1] ?? '', left, y, {
      font: 'bold',
      size: 15,
      width: width / 2,
    });
  }
  const column = left + width / 2;
  const headWidth = width / 2;
  let headEnd = write(document.title, column, y, {
    font: 'bold',
    size: 17,
    width: headWidth,
    align: 'right',
  });
  headEnd = write(document.number, column, headEnd + 1, {
    color: soft,
    width: headWidth,
    align: 'right',
  });
  headEnd = write(document.dates, column, headEnd, {
    color: soft,
    width: headWidth,
    align: 'right',
  });
  y = Math.max(logoEnd + 22, headEnd + 14);
  rule(y, look.color, 1);
  y += 18;

  // Both parties
  const party = ({ label, lines }: QuoteDocument['recipient'], x: number) => {
    let end = write(label, x, y, {
      color: soft,
      size: 8.5,
      width: width / 2 - 16,
    });
    lines.forEach((line, index) => {
      end = write(line, x, end + 1, {
        font: index === 0 ? 'bold' : 'regular',
        width: width / 2 - 16,
      });
    });
    return end;
  };
  y =
    Math.max(party(document.recipient, left), party(document.sender, column)) +
    20;

  if (document.note) {
    pdf.font('regular').fontSize(9.5);
    need(Math.min(200, pdf.heightOfString(document.note, { width })));
    y = write(document.note, left, y, { width }) + 16;
  }

  // What is offered
  const amountWidth = 110;
  const textWidth = width - amountWidth - 16;
  const section = ({ title, lines }: DocumentSection) => {
    need(60);
    y = write(title, left, y, { font: 'bold', size: 10.5 }) + 5;
    rule(y);
    y += 7;
    for (const line of lines) {
      pdf.font('regular').fontSize(9.5);
      const height =
        pdf.heightOfString(line.title, { width: textWidth, lineGap: 2 }) +
        (line.detail
          ? pdf
              .fontSize(8.5)
              .heightOfString(line.detail, { width: textWidth, lineGap: 2 })
          : 0);
      need(height + 14);
      const top = y;
      y = write(line.title, left, top, { font: 'medium', width: textWidth });
      if (line.detail)
        y = write(line.detail, left, y, {
          color: soft,
          size: 8.5,
          width: textWidth,
        });
      write(line.amount, right - amountWidth, top, {
        font: 'medium',
        width: amountWidth,
        align: 'right',
      });
      y += 6;
      rule(y);
      y += 7;
    }
    y += 10;
  };
  document.sections.forEach(section);

  if (document.totals.length > 0) {
    const height = 20 + document.totals.length * 20;
    need(height);
    pdf.roundedRect(left, y, width, height, 6).fill('#f8f7ff');
    y += 10;
    const box = 250;
    const x = right - box - 12;
    document.totals.forEach(({ label, amount }, index) => {
      const isMain = index === 0;
      const style = {
        font: isMain ? 'bold' : 'regular',
        size: isMain ? 11.5 : 9.5,
      } as const;
      const top = y;
      write(amount, x + box / 2, top, {
        ...style,
        width: box / 2,
        align: 'right',
      });
      write(label, x, top, { ...style, width: box / 2 + 20 });
      y += 20;
    });
    y += 20;
    if (document.savings)
      y = write(document.savings, left, y + 4, { color: soft }) + 6;
    y += 10;
  }
  if (document.options) section(document.options);

  // Nobody signs a page without the terms, so both move on together.
  const terms = document.terms.join(' ');
  const signatureHeight = 74;
  need(
    pdf
      .font('regular')
      .fontSize(8.5)
      .heightOfString(terms, { width, lineGap: 2 }) + signatureHeight
  );
  y = write(terms, left, y, { color: soft, size: 8.5, width });
  const line = y + 54;
  const dateWidth = 130;
  const nameLeft = left + dateWidth + 28;
  const { signature } = document;
  if (signature.date)
    write(signature.date, left, line - 18, { width: dateWidth });
  if (signature.name && !look.strokes)
    write(signature.name, nameLeft, line - 22, { font: 'medium', size: 13 });
  if (look.strokes) {
    const scale = 48 / signatureSize.height;
    pdf
      .save()
      .translate(nameLeft, line - 50)
      .scale(scale)
      .path(signaturePath(look.strokes))
      .lineWidth(1.4 / scale)
      .lineCap('round')
      .lineJoin('round')
      .stroke(ink)
      .restore();
  }
  pdf
    .moveTo(left, line)
    .lineTo(left + dateWidth, line)
    .lineWidth(0.8)
    .strokeColor(soft)
    .stroke();
  pdf.moveTo(nameLeft, line).lineTo(right, line).stroke();
  write(signature.dateLabel, left, line + 5, {
    color: soft,
    size: 8.5,
    width: dateWidth,
  });
  write(
    signature.name
      ? `${signature.nameLabel} ${signature.name}`
      : signature.nameLabel,
    nameLeft,
    line + 5,
    { color: soft, size: 8.5 }
  );

  // Foot of every page, inside the bottom margin
  const { start, count } = pdf.bufferedPageRange();
  for (let index = start; index < start + count; index += 1) {
    pdf.switchToPage(index);
    pdf.page.margins.bottom = 0;
    const top = footerTop;
    rule(top - 8);
    write(document.footer.join('  ·  '), left, top, {
      color: soft,
      size: 7,
      width: width - 60,
    });
    write(`${index - start + 1} / ${count}`, right - 50, top, {
      color: soft,
      size: 7,
      width: 50,
      align: 'right',
    });
  }

  pdf.end();
  await finished;
  const bytes = Buffer.concat(chunks);
  return {
    pdf: bytes,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}
