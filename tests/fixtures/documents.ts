import {
  Document as DocxDocument,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
} from "docx";
import { PDFDocument, StandardFonts } from "pdf-lib";

export function utf8Bytes(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

export async function pdfFixture(pages: string[]): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);

  for (const [index, text] of pages.entries()) {
    const page = document.addPage();
    if (text.length > 0) {
      page.drawText(text, { x: 40, y: 700, font, size: 14 });
    }
    if (index === 0 && pages.length === 1) {
      page.drawRectangle({ x: 40, y: 100, width: 200, height: 40 });
    }
  }

  return document.save();
}

export async function docxFixture(): Promise<Uint8Array> {
  const document = new DocxDocument({
    sections: [
      {
        children: [
          new Paragraph({ text: "Project Report", heading: HeadingLevel.HEADING_1 }),
          new Paragraph({ text: "Intro paragraph for extraction." }),
          new Paragraph({ text: "Details", heading: HeadingLevel.HEADING_2 }),
          new Paragraph({ text: "Second paragraph." }),
          new Table({
            rows: [
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph("Name")] }),
                  new TableCell({ children: [new Paragraph("Value")] }),
                ],
              }),
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph("Alpha")] }),
                  new TableCell({ children: [new Paragraph("42")] }),
                ],
              }),
            ],
          }),
        ],
      },
    ],
  });
  return Packer.toBuffer(document);
}

export function corruptedFixture(): Uint8Array {
  return utf8Bytes("this is not a valid office document");
}
