import crypto from 'node:crypto';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import sharp from 'sharp';
import { sanitizeCalendarFilenameSegment } from '@clinic-fourteens/shared';
import type { MediaStorageAdapter } from '../../adapters/media-storage.adapter.js';
import { getWibClock } from '../public-seo/helpers.js';

export interface PrescriptionPdfItemInput {
  name: string;
  bpomNie: string;
  classLabel: string;
  prescribedQty: number;
  dosageInstructions: string;
}

export interface PrescriptionPdfInput {
  pickupRefId: string;
  status: string;
  issuedAt: string | Date;
  expiresAt: string | Date;
  signingKeyId: string;
  signatureEd25519: string;
  signatureVerified: boolean;
  kycVerifiedAt: string | Date | null;
  clinicalNotes: string | null;
  patientName: string;
  doctor: {
    fullName: string;
    specialty: string;
    strNumber: string;
    sipNumber: string;
    sipExpiryDate: string;
    signatureWebpKey: string | null;
  };
  items: PrescriptionPdfItemInput[];
  storage: MediaStorageAdapter;
}

/**
 * Strip characters outside printable WinAnsi range so StandardFonts never throw on emojis/unsupported glyphs.
 */
function toPdfSafeText(input: string): string {
  return input
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
    .trim();
}

function wrapText(text: string, maxChars: number): string[] {
  const words = toPdfSafeText(text).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word.slice(0, maxChars);
    } else if (current.length + 1 + word.length <= maxChars) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = word.slice(0, maxChars);
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function getPrescriptionWatermarkLabel(status: string): string | null {
  const upper = status.toUpperCase();
  if (upper === 'EXPIRED_7D') return 'EXPIRED';
  if (upper === 'CONSUMED_ONLINE' || upper === 'REDEEMED_OFFLINE') return 'REDEEMED';
  if (upper === 'VOIDED') return 'VOIDED';
  return null;
}

export function buildPrescriptionPdfFilename(pickupRefId: string): string {
  const safeCode = sanitizeCalendarFilenameSegment(pickupRefId);
  return `ClinicFourteens-Rx-${safeCode}.pdf`;
}

export function buildPrescriptionPdfDisposition(pickupRefId: string, download: boolean): string {
  const filename = buildPrescriptionPdfFilename(pickupRefId);
  return `${download ? 'attachment' : 'inline'}; filename="${filename}"`;
}

export async function buildPrescriptionPdfBuffer(input: PrescriptionPdfInput): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`Clinic Fourteens E-Prescription ${toPdfSafeText(input.pickupRefId)}`);
  pdfDoc.setAuthor('Clinic Fourteens');
  pdfDoc.setSubject('Signed Electronic Prescription');

  const pageWidth = 595.28; // A4 width pt
  const pageHeight = 841.89; // A4 height pt
  let page = pdfDoc.addPage([pageWidth, pageHeight]);

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.CourierBold);

  const navy = rgb(0.059, 0.161, 0.259); // #0F2942
  const ink = rgb(0.059, 0.09, 0.165); // #0F172A
  const muted = rgb(0.278, 0.333, 0.412); // #475569
  const sky = rgb(0.776, 0.906, 1.0); // #C6E7FF
  const cyanTint = rgb(0.831, 0.965, 1.0); // #D4F6FF
  const border = rgb(0.8, 0.85, 0.9);
  const green = rgb(0.082, 0.502, 0.239); // #15803D
  const red = rgb(0.725, 0.11, 0.11); // #B91C1C

  const marginX = 42;
  const contentWidth = pageWidth - marginX * 2;

  // Header Banner
  page.drawRectangle({
    x: 0,
    y: pageHeight - 102,
    width: pageWidth,
    height: 102,
    color: sky,
  });
  page.drawText('CLINIC FOURTEENS', {
    x: marginX,
    y: pageHeight - 44,
    size: 20,
    font: fontBold,
    color: navy,
  });
  page.drawText('Signed Electronic Prescription (Resep Elektronik)', {
    x: marginX,
    y: pageHeight - 64,
    size: 11,
    font: fontRegular,
    color: navy,
  });
  page.drawText('Jl. Kesehatan No. 14, Kebayoran Baru, Jakarta Selatan 12120', {
    x: marginX,
    y: pageHeight - 82,
    size: 8.5,
    font: fontRegular,
    color: muted,
  });

  // Reference Code right side
  page.drawText(`RX REF: ${toPdfSafeText(input.pickupRefId)}`, {
    x: pageWidth - marginX - 185,
    y: pageHeight - 46,
    size: 12,
    font: fontMono,
    color: navy,
  });
  page.drawText(`STATUS: ${toPdfSafeText(input.status.replaceAll('_', ' '))}`, {
    x: pageWidth - marginX - 185,
    y: pageHeight - 64,
    size: 9.5,
    font: fontBold,
    color: getPrescriptionWatermarkLabel(input.status) ? red : green,
  });

  let y = pageHeight - 130;

  // Dates strip (WIB GMT+7)
  const issuedWib = getWibClock(new Date(input.issuedAt)).timestampLabel;
  const expiresWib = getWibClock(new Date(input.expiresAt)).timestampLabel;

  page.drawRectangle({
    x: marginX,
    y: y - 34,
    width: contentWidth,
    height: 44,
    color: cyanTint,
    borderColor: border,
    borderWidth: 1,
  });
  page.drawText('ISSUED (WIB GMT+7)', { x: marginX + 12, y: y - 4, size: 7.5, font: fontBold, color: muted });
  page.drawText(toPdfSafeText(issuedWib), { x: marginX + 12, y: y - 20, size: 10, font: fontMono, color: ink });

  page.drawText('VALID UNTIL (WIB GMT+7)', { x: marginX + 265, y: y - 4, size: 7.5, font: fontBold, color: muted });
  page.drawText(toPdfSafeText(expiresWib), { x: marginX + 265, y: y - 20, size: 10, font: fontMono, color: ink });

  y -= 58;

  // Doctor & Patient columns (strictly ZERO raw KTP NIK anywhere in PDF!)
  const colW = (contentWidth - 14) / 2;
  page.drawRectangle({
    x: marginX,
    y: y - 82,
    width: colW,
    height: 88,
    color: rgb(0.984, 0.984, 0.984),
    borderColor: border,
    borderWidth: 1,
  });
  page.drawText('ISSUING CLINICIAN', { x: marginX + 12, y: y - 10, size: 7.5, font: fontBold, color: muted });
  page.drawText(toPdfSafeText(input.doctor.fullName), { x: marginX + 12, y: y - 28, size: 11, font: fontBold, color: ink });
  page.drawText(toPdfSafeText(input.doctor.specialty), { x: marginX + 12, y: y - 42, size: 9, font: fontRegular, color: muted });
  page.drawText(`STR: ${toPdfSafeText(input.doctor.strNumber)} (Valid Seumur Hidup)`, {
    x: marginX + 12,
    y: y - 58,
    size: 8,
    font: fontRegular,
    color: ink,
  });
  page.drawText(`SIP: ${toPdfSafeText(input.doctor.sipNumber)} (Exp ${toPdfSafeText(input.doctor.sipExpiryDate)})`, {
    x: marginX + 12,
    y: y - 72,
    size: 8,
    font: fontRegular,
    color: ink,
  });

  const rightX = marginX + colW + 14;
  page.drawRectangle({
    x: rightX,
    y: y - 82,
    width: colW,
    height: 88,
    color: rgb(0.984, 0.984, 0.984),
    borderColor: border,
    borderWidth: 1,
  });
  page.drawText('PATIENT', { x: rightX + 12, y: y - 10, size: 7.5, font: fontBold, color: muted });
  page.drawText(toPdfSafeText(input.patientName), { x: rightX + 12, y: y - 28, size: 11, font: fontBold, color: ink });
  page.drawText(
    input.kycVerifiedAt
      ? 'Identity: Verified on file'
      : 'Identity: Verification pending',
    { x: rightX + 12, y: y - 46, size: 9, font: fontRegular, color: input.kycVerifiedAt ? green : muted },
  );
  page.drawText('Privacy notice: National ID omitted from PDF.', {
    x: rightX + 12,
    y: y - 62,
    size: 8,
    font: fontRegular,
    color: muted,
  });

  y -= 112;

  // Prescribed Medicines Table
  page.drawText('PRESCRIBED MEDICATIONS', { x: marginX, y, size: 9.5, font: fontBold, color: navy });
  y -= 12;
  page.drawLine({ start: { x: marginX, y }, end: { x: marginX + contentWidth, y }, thickness: 1, color: navy });
  y -= 16;

  page.drawText('Medication & BPOM NIE', { x: marginX + 4, y, size: 8, font: fontBold, color: muted });
  page.drawText('Class', { x: marginX + 245, y, size: 8, font: fontBold, color: muted });
  page.drawText('Qty', { x: marginX + 335, y, size: 8, font: fontBold, color: muted });
  page.drawText('Dosage Instructions (Sig)', { x: marginX + 370, y, size: 8, font: fontBold, color: muted });
  y -= 8;
  page.drawLine({ start: { x: marginX, y }, end: { x: marginX + contentWidth, y }, thickness: 0.5, color: border });
  y -= 16;

  const drawWatermarkOnPage = (targetPage: typeof page) => {
    const watermark = getPrescriptionWatermarkLabel(input.status);
    if (!watermark) return;
    targetPage.drawText(watermark, {
      x: 110,
      y: 330,
      size: 74,
      font: fontBold,
      color: rgb(0.75, 0.12, 0.12),
      opacity: 0.17,
      rotate: degrees(34),
    });
  };

  for (const item of input.items) {
    const nameLines = wrapText(item.name, 34);
    const sigLines = wrapText(item.dosageInstructions, 28);
    const rowLines = Math.max(nameLines.length + 1, sigLines.length, 2);
    const rowHeight = rowLines * 12 + 12;

    if (y - rowHeight < 180) {
      drawWatermarkOnPage(page);
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      y = pageHeight - 60;
    }

    nameLines.forEach((line, idx) => {
      page.drawText(line, { x: marginX + 4, y: y - idx * 12, size: 9.5, font: fontBold, color: ink });
    });
    page.drawText(`NIE: ${toPdfSafeText(item.bpomNie)}`, {
      x: marginX + 4,
      y: y - nameLines.length * 12,
      size: 8,
      font: fontRegular,
      color: muted,
    });

    page.drawText(toPdfSafeText(item.classLabel.slice(0, 16)), {
      x: marginX + 245,
      y,
      size: 8.5,
      font: fontRegular,
      color: ink,
    });
    page.drawText(String(item.prescribedQty), {
      x: marginX + 340,
      y,
      size: 9.5,
      font: fontMono,
      color: ink,
    });
    sigLines.forEach((line, idx) => {
      page.drawText(line, { x: marginX + 370, y: y - idx * 12, size: 8.5, font: fontRegular, color: ink });
    });

    y -= rowHeight;
    page.drawLine({ start: { x: marginX, y: y + 6 }, end: { x: marginX + contentWidth, y: y + 6 }, thickness: 0.5, color: border });
  }

  if (input.clinicalNotes) {
    y -= 10;
    page.drawText('CLINICAL NOTES', { x: marginX, y, size: 8.5, font: fontBold, color: navy });
    y -= 14;
    for (const line of wrapText(input.clinicalNotes, 88)) {
      page.drawText(line, { x: marginX, y, size: 9, font: fontRegular, color: ink });
      y -= 12;
    }
  }

  // Footer signature + Ed25519 verification stamp
  const footerY = 148;
  page.drawLine({ start: { x: marginX, y: footerY + 12 }, end: { x: marginX + contentWidth, y: footerY + 12 }, thickness: 1, color: border });

  const fingerprint = crypto
    .createHash('sha256')
    .update(input.signatureEd25519)
    .digest('hex')
    .slice(0, 16)
    .toUpperCase();

  page.drawText('DIGITAL SIGNATURE VERIFICATION (ED25519)', {
    x: marginX,
    y: footerY - 6,
    size: 8,
    font: fontBold,
    color: navy,
  });
  page.drawText(
    input.signatureVerified ? 'STATUS: CRYPTOGRAPHICALLY VERIFIED' : 'STATUS: SIGNATURE VERIFICATION FAILED',
    {
      x: marginX,
      y: footerY - 22,
      size: 9,
      font: fontBold,
      color: input.signatureVerified ? green : red,
    },
  );
  page.drawText(`Key ID: ${toPdfSafeText(input.signingKeyId)}`, {
    x: marginX,
    y: footerY - 38,
    size: 8.5,
    font: fontRegular,
    color: muted,
  });
  page.drawText(`Fingerprint: ${fingerprint}`, {
    x: marginX,
    y: footerY - 52,
    size: 8.5,
    font: fontMono,
    color: ink,
  });
  page.drawText('Single-use E-Prescription: Path A (Online) or Path B (Clinic Pickup) only.', {
    x: marginX,
    y: footerY - 76,
    size: 7.5,
    font: fontRegular,
    color: muted,
  });

  // Clinician signature image (convert stored WebP -> PNG buffer via sharp in memory)
  const sigBoxX = pageWidth - marginX - 180;
  page.drawText('PHYSICIAN SIGNATURE', {
    x: sigBoxX,
    y: footerY - 6,
    size: 8,
    font: fontBold,
    color: muted,
  });

  let embeddedSignature = false;
  if (input.doctor.signatureWebpKey) {
    try {
      const rawSig = await input.storage.getObject(input.doctor.signatureWebpKey);
      if (rawSig && rawSig.length > 0) {
        const pngBuf = await sharp(rawSig).png().toBuffer();
        const sigImage = await pdfDoc.embedPng(pngBuf);
        const scaled = sigImage.scaleToFit(155, 52);
        page.drawImage(sigImage, {
          x: sigBoxX,
          y: footerY - 64,
          width: scaled.width,
          height: scaled.height,
        });
        embeddedSignature = true;
      }
    } catch {
      embeddedSignature = false;
    }
  }

  if (!embeddedSignature) {
    page.drawText('Digitally signed on file', {
      x: sigBoxX,
      y: footerY - 40,
      size: 9,
      font: fontRegular,
      color: muted,
    });
  }

  page.drawLine({
    start: { x: sigBoxX, y: footerY - 68 },
    end: { x: sigBoxX + 165, y: footerY - 68 },
    thickness: 0.75,
    color: ink,
  });
  page.drawText(toPdfSafeText(input.doctor.fullName), {
    x: sigBoxX,
    y: footerY - 82,
    size: 8.5,
    font: fontBold,
    color: ink,
  });

  drawWatermarkOnPage(page);

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}
